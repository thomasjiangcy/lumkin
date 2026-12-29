#include <libavutil/error.h>
#include <libavutil/mem.h>
#include "libavutil/slicethread.h"

struct AVSliceThread {
  void *priv;
  int (*work)(void *priv, int job, int thread, int jobs, int threads);
  int (*main)(void *priv);
};

int avpriv_slicethread_create2(AVSliceThread **out, void *priv, int (*work)(void *, int, int, int, int),
                               int (*first)(void *), int threads) {
  AVSliceThread *t = av_mallocz(sizeof(*t));
  if (!t) return AVERROR(ENOMEM);
  t->priv = priv;
  t->work = work;
  t->main = first;
  *out = t;
  return 1;
}
int avpriv_slicethread_execute2(AVSliceThread *t, int jobs, int with_main) {
  int bad = 0;
  for (int i = 0; i < jobs; i++) {
    int r = t->work(t->priv, i, 0, jobs, 1);
    if (r < 0 && !bad) bad = r;
  }
  if (with_main) {
    int r = t->main(t->priv);
    if (r < 0 && !bad) bad = r;
  }
  return bad;
}
void avpriv_slicethread_free(AVSliceThread **t) { av_freep(t); }
