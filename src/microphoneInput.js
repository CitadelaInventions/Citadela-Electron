export function attachMicrophoneInput(container, part, preview) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'pcb-tool';
  button.textContent = 'Use laptop microphone';
  button.setAttribute('aria-pressed', 'false');
  const level = document.createElement('meter');
  level.min = 0;
  level.max = 1;
  level.value = 0;
  level.setAttribute('aria-label', 'Microphone input level');
  const status = document.createElement('small');
  status.setAttribute('role', 'status');
  container.append(button, level, status);
  let stream, context, timer, request = 0;
  function stop() {
    request += 1;
    clearInterval(timer);
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    if (context) void context.close().catch(() => {});
    context = null;
    level.value = 0;
    button.disabled = false;
    button.textContent = 'Use laptop microphone';
    button.setAttribute('aria-pressed', 'false');
    status.textContent = '';
    preview(part.id, 'liveAudio', undefined);
  }
  button.addEventListener('click', async () => {
    if (stream) { stop(); return; }
    const active = ++request;
    button.disabled = true;
    status.textContent = 'Opening the default input…';
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Enable microphone access for the desktop app in Windows.');
      const capture = await navigator.mediaDevices.getUserMedia({ video: false, audio: {
        echoCancellation: false, autoGainControl: false, noiseSuppression: false, channelCount: 1,
      } });
      if (request !== active) { capture.getTracks().forEach((track) => track.stop()); return; }
      stream = capture;
      context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(analyser);
      await context.resume();
      if (request !== active) return;
      stream.getAudioTracks()[0].addEventListener('ended', () => {
        if (request === active) { stop(); status.textContent = 'Microphone disconnected.'; }
      });
      button.textContent = 'Stop microphone';
      button.setAttribute('aria-pressed', 'true');
      button.disabled = false;
      status.textContent = 'Live input';
      timer = setInterval(() => {
        const samples = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(samples);
        const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
        level.value = Math.min(1, rms * 3);
        preview(part.id, 'liveAudio', { samples, rate: context.sampleRate });
      }, 42);
    } catch (error) {
      if (request !== active) return;
      stop();
      status.textContent = error.name === 'NotAllowedError' ? 'Microphone access is disabled in Windows.' : error.message;
    }
  });
  return stop;
}
