export async function openCapture(source, { mediaDevices, micDevice = '', authorize }) {
  if (!['mic', 'system'].includes(source)) throw new Error('Неизвестный источник звука');
  const permission = await authorize(source === 'system' ? 'system-audio-arm' : 'microphone-permission');
  if (permission?.error) throw new Error(permission.error);
  let stream;
  try {
    stream = source === 'system'
      ? await mediaDevices.getDisplayMedia({ audio: true, video: { frameRate: { ideal: 1, max: 1 } }, systemAudio: 'include' })
      : await mediaDevices.getUserMedia({ audio: { ...(micDevice ? { deviceId: { exact: micDevice } } : {}), channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    const audio = stream.getAudioTracks();
    if (!audio.length || audio.every(track => track.readyState !== 'live')) {
      throw new Error(source === 'system' ? 'Системный звук недоступен. Разрешите GPT Chat запись системного аудио в настройках конфиденциальности macOS и попробуйте снова.' : 'Микрофон не передаёт звук. Проверьте устройство и разрешение macOS.');
    }
    // The display API requires a video source. Main supplies only our own UI;
    // discard this track immediately and feed only loopback audio into ASR.
    for (const track of stream.getVideoTracks()) { track.stop(); stream.removeTrack(track); }
    return stream;
  } catch (error) {
    stream?.getTracks().forEach(track => track.stop());
    if (error.name === 'NotAllowedError') throw new Error(source === 'system' ? 'Разрешите GPT Chat запись системного аудио в настройках конфиденциальности macOS.' : 'Разрешите GPT Chat доступ к микрофону в настройках macOS.');
    throw error;
  }
}
