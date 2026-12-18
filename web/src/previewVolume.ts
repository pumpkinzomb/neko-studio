// Only initialize when loading a media source. Never reset the listener's
// volume on play, seek, re-render, or change the encoded audio.
export function initPreviewVolume({currentTarget}: {currentTarget: HTMLVideoElement}) {
  currentTarget.volume = 0.5;
}
