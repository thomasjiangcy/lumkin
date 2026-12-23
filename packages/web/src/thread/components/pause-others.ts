export const pauseOthers = (playing: HTMLMediaElement) => {
  for (const other of document.querySelectorAll<HTMLMediaElement>("audio, video")) {
    if (other !== playing) {
      other.pause();
    }
  }
};
