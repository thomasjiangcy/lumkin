#include <emscripten.h>
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/display.h>
#include <libswscale/swscale.h>

#define EXPORT EMSCRIPTEN_KEEPALIVE
#define READ_AT_ONCE (1 << 18)
#define HALF_A_MILLISECOND 0.0005

__attribute__((import_module("video"), import_name("read"))) int read_at(uint8_t *to, int size, double from);

static double file_size;
static double file_position;
static AVFormatContext *file;
static AVStream *track;
static AVCodecContext *decoder;
static AVPacket *packet;
static AVFrame *shown;
static AVFrame *next;
static int ended;
static double measured;
static AVPacket *picture;
static struct SwsContext *shrink;
static struct SwsContext *convert;

static int read_file(void *unused, uint8_t *to, int size) {
  int got = read_at(to, size, file_position);

  if (got <= 0) return AVERROR_EOF;
  file_position += got;
  return got;
}

static int64_t seek_file(void *unused, int64_t to, int whence) {
  whence &= ~AVSEEK_FORCE;
  if (whence == AVSEEK_SIZE) return (int64_t)file_size;
  if (whence == SEEK_CUR) to += (int64_t)file_position;
  if (whence == SEEK_END) to += (int64_t)file_size;
  if (to < 0) return AVERROR(EINVAL);
  file_position = (double)to;
  return to;
}

static double seconds_at(int64_t timestamp) {
  int64_t first = track->start_time == AV_NOPTS_VALUE ? 0 : track->start_time;

  return (double)(timestamp - first) * av_q2d(track->time_base);
}

static int64_t timestamp_at(double seconds) {
  int64_t first = track->start_time == AV_NOPTS_VALUE ? 0 : track->start_time;

  return (int64_t)floor(seconds / av_q2d(track->time_base)) + first;
}

static int quarter_turns(void) {
  const AVPacketSideData *matrix =
      av_packet_side_data_get(track->codecpar->coded_side_data, track->codecpar->nb_coded_side_data,
                              AV_PKT_DATA_DISPLAYMATRIX);
  double turned = matrix ? av_display_rotation_get((const int32_t *)matrix->data) : 0;

  return isnan(turned) ? 0 : ((int)lrint(-turned / 90) % 4 + 4) % 4;
}

static double pixel_shape(void) {
  AVRational shape = av_guess_sample_aspect_ratio(file, track, NULL);

  return shape.num > 0 && shape.den > 0 ? av_q2d(shape) : 1;
}

static double known_seconds(void) {
  if (track->duration != AV_NOPTS_VALUE) return track->duration * av_q2d(track->time_base);
  return file->duration == AV_NOPTS_VALUE ? 0 : file->duration / (double)AV_TIME_BASE;
}

static double seconds_to_its_end(void) {
  double seconds = 0;

  while (av_read_frame(file, packet) >= 0) {
    if (packet->stream_index == track->index && packet->pts != AV_NOPTS_VALUE) {
      seconds = FFMAX(seconds, seconds_at(packet->pts + packet->duration));
    }
    av_packet_unref(packet);
  }
  return seconds;
}

EXPORT int open_video(double size) {
  const AVCodec *codec;
  int result;

  av_log_set_level(AV_LOG_QUIET);
  file_size = size;
  file = avformat_alloc_context();
  packet = av_packet_alloc();
  picture = av_packet_alloc();
  shown = av_frame_alloc();
  next = av_frame_alloc();
  if (!file || !packet || !picture || !shown || !next) return AVERROR(ENOMEM);
  file->pb = avio_alloc_context(av_malloc(READ_AT_ONCE), READ_AT_ONCE, 0, NULL, read_file, NULL, seek_file);
  if (!file->pb) return AVERROR(ENOMEM);
  if ((result = avformat_open_input(&file, NULL, NULL, NULL)) < 0) return result;
  if ((result = avformat_find_stream_info(file, NULL)) < 0) return result;
  if ((result = av_find_best_stream(file, AVMEDIA_TYPE_VIDEO, -1, -1, NULL, 0)) < 0) return result;
  track = file->streams[result];
  for (unsigned i = 0; i < file->nb_streams; i++) {
    if (file->streams[i] != track) file->streams[i]->discard = AVDISCARD_ALL;
  }
  if (!(codec = avcodec_find_decoder(track->codecpar->codec_id))) return AVERROR_DECODER_NOT_FOUND;
  if (!(decoder = avcodec_alloc_context3(codec))) return AVERROR(ENOMEM);
  if ((result = avcodec_parameters_to_context(decoder, track->codecpar)) < 0) return result;
  decoder->pkt_timebase = track->time_base;
  if ((result = avcodec_open2(decoder, codec, NULL)) < 0) return result;
  measured = known_seconds();
  if (measured <= 0) measured = seconds_to_its_end();
  return 0;
}

EXPORT int is_unknown_codec(int result) { return result == AVERROR_DECODER_NOT_FOUND; }
EXPORT int has_no_picture(int result) { return result == AVERROR_STREAM_NOT_FOUND; }
EXPORT const char *codec_name(void) { return avcodec_get_name(track->codecpar->codec_id); }

EXPORT double video_seconds(void) { return measured; }

EXPORT int video_width(void) {
  return quarter_turns() % 2 ? track->codecpar->height : (int)lrint(track->codecpar->width * pixel_shape());
}

EXPORT int video_height(void) {
  return quarter_turns() % 2 ? (int)lrint(track->codecpar->width * pixel_shape()) : track->codecpar->height;
}

static int decode_next(void) {
  int result;

  av_frame_unref(next);
  while ((result = avcodec_receive_frame(decoder, next)) == AVERROR(EAGAIN)) {
    int read;

    while ((read = av_read_frame(file, packet)) >= 0 && packet->stream_index != track->index) {
      av_packet_unref(packet);
    }
    avcodec_send_packet(decoder, read < 0 ? NULL : packet);
    av_packet_unref(packet);
  }
  return result;
}

static int is_ahead(int64_t wanted) {
  if (!shown->buf[0] || wanted < shown->best_effort_timestamp) return 0;
  int keyframe = av_index_search_timestamp(track, wanted, AVSEEK_FLAG_BACKWARD);
  const AVIndexEntry *entry = keyframe < 0 ? NULL : avformat_index_get_entry(track, keyframe);

  return entry && entry->timestamp <= shown->best_effort_timestamp;
}

static int show(int64_t wanted) {
  int result;

  if (!is_ahead(wanted)) {
    if ((result = av_seek_frame(file, track->index, wanted, AVSEEK_FLAG_BACKWARD)) < 0 &&
        (result = av_seek_frame(file, track->index, wanted, 0)) < 0) {
      return result;
    }
    avcodec_flush_buffers(decoder);
    av_frame_unref(shown);
    av_frame_unref(next);
    ended = 0;
  }
  while (!ended) {
    if (!next->buf[0]) {
      result = decode_next();
      if (result < 0) {
        ended = 1;
        break;
      }
    }
    if (shown->buf[0] && next->best_effort_timestamp > wanted) break;
    av_frame_unref(shown);
    av_frame_move_ref(shown, next);
  }
  return shown->buf[0] ? 0 : AVERROR_INVALIDDATA;
}

static AVFrame *new_frame(int width, int height, enum AVPixelFormat format) {
  AVFrame *frame = av_frame_alloc();

  if (!frame) return NULL;
  frame->width = width;
  frame->height = height;
  frame->format = format;
  if (av_frame_get_buffer(frame, 0) < 0) av_frame_free(&frame);
  return frame;
}

static AVFrame *new_picture(int width, int height) {
  AVFrame *frame = new_frame(width, height, AV_PIX_FMT_YUV420P);

  if (!frame) return NULL;
  frame->color_range = AVCOL_RANGE_JPEG;
  frame->colorspace = AVCOL_SPC_SMPTE170M;
  frame->color_primaries = AVCOL_PRI_BT709;
  frame->color_trc = AVCOL_TRC_IEC61966_2_1;
  return frame;
}

static int is_ordinary(enum AVColorTransferCharacteristic transfer) {
  return transfer != AVCOL_TRC_ARIB_STD_B67 && transfer != AVCOL_TRC_SMPTE2084;
}

static AVFrame *shrunk(int longest) {
  double width = shown->width * pixel_shape();
  double scale = FFMIN(1, longest / FFMAX(width, shown->height));
  AVFrame *small = new_frame(FFMAX(2, (int)lrint(width * scale / 2) * 2),
                             FFMAX(2, (int)lrint(shown->height * scale / 2) * 2), shown->format);

  if (!small) return NULL;
  small->color_range = shown->color_range;
  small->colorspace = shown->colorspace == AVCOL_SPC_UNSPECIFIED ? AVCOL_SPC_BT709 : shown->colorspace;
  small->color_primaries = shown->color_primaries == AVCOL_PRI_UNSPECIFIED ? AVCOL_PRI_BT709 : shown->color_primaries;
  small->color_trc = is_ordinary(shown->color_trc) ? AVCOL_TRC_IEC61966_2_1 : shown->color_trc;
  small->chroma_location = shown->chroma_location;
  shown->colorspace = small->colorspace;
  shown->color_primaries = small->color_primaries;
  shown->color_trc = small->color_trc;
  if (sws_scale_frame(shrink, small, shown) < 0) av_frame_free(&small);
  return small;
}

static AVFrame *turned(const AVFrame *from, int turns) {
  int sideways = turns % 2;
  AVFrame *to = new_picture(sideways ? from->height : from->width, sideways ? from->width : from->height);

  if (!to) return NULL;
  for (int plane = 0; plane < 3; plane++) {
    int width = plane ? from->width / 2 : from->width;
    int height = plane ? from->height / 2 : from->height;

    for (int y = 0; y < height; y++) {
      for (int x = 0; x < width; x++) {
        int to_x = turns == 1 ? height - 1 - y : turns == 2 ? width - 1 - x : turns == 3 ? y : x;
        int to_y = turns == 1 ? x : turns == 2 ? height - 1 - y : turns == 3 ? width - 1 - x : y;

        to->data[plane][to_y * to->linesize[plane] + to_x] = from->data[plane][y * from->linesize[plane] + x];
      }
    }
  }
  return to;
}

static int encode(AVFrame *frame) {
  AVCodecContext *encoder = avcodec_alloc_context3(avcodec_find_encoder(AV_CODEC_ID_MJPEG));
  int result;

  if (!encoder) return AVERROR(ENOMEM);
  encoder->width = frame->width;
  encoder->height = frame->height;
  encoder->pix_fmt = frame->format;
  encoder->color_range = frame->color_range;
  encoder->time_base = (AVRational){1, 1};
  encoder->flags |= AV_CODEC_FLAG_QSCALE;
  encoder->global_quality = 4 * FF_QP2LAMBDA;
  frame->quality = encoder->global_quality;
  frame->pts = 0;
  av_packet_unref(picture);
  if ((result = avcodec_open2(encoder, NULL, NULL)) >= 0 && (result = avcodec_send_frame(encoder, frame)) >= 0 &&
      (result = avcodec_send_frame(encoder, NULL)) >= 0) {
    result = avcodec_receive_packet(encoder, picture);
  }
  avcodec_free_context(&encoder);
  return result;
}

static int prepare_colors(void) {
  if (convert) return 0;
  shrink = sws_alloc_context();
  convert = sws_alloc_context();
  if (!shrink || !convert) return AVERROR(ENOMEM);
  shrink->flags = SWS_BILINEAR;
  convert->flags = SWS_BILINEAR;
  convert->intent = SWS_INTENT_PERCEPTUAL;
  return 0;
}

static int draw(int longest) {
  AVFrame *small = shrunk(longest);
  AVFrame *plain = small ? new_picture(small->width, small->height) : NULL;
  AVFrame *upright = NULL;
  int result = AVERROR(ENOMEM);

  if (plain && (result = sws_scale_frame(convert, plain, small)) >= 0) {
    upright = turned(plain, quarter_turns());
    result = upright ? encode(upright) : AVERROR(ENOMEM);
  }
  av_frame_free(&small);
  av_frame_free(&plain);
  av_frame_free(&upright);
  return result;
}

EXPORT int find_frame(double seconds) { return show(timestamp_at(seconds + HALF_A_MILLISECOND)); }
EXPORT double frame_seconds(void) { return seconds_at(shown->best_effort_timestamp); }

EXPORT int draw_frame(int longest) {
  int result = prepare_colors();

  return result < 0 || (result = draw(longest)) < 0 ? result : picture->size;
}

EXPORT const uint8_t *drawn(void) { return picture->data; }
