// Development commit 0
const { ipcRenderer } = require('electron');

let progress = 0;
const progressBar = document.getElementById('progress');
const statusText = document.getElementById('status');
const continueButton = document.getElementById('continue');

const loadingStates = {
  INITIALIZING: 'Initializing...',
  LOADING_MODELS: 'Loading voice recognition...',
  STARTING_SERVER: 'Starting services...',
  READY: 'Done!',
  ERROR: 'Error starting services'
};

ipcRenderer.on('python-output', (event, data) => {
  const statusEl = document.getElementById('status');
  const progressEl = document.getElementById('progress');
  
  // Handle different initialization stages
  if (data.includes('Initializing Whisper model')) {
    statusEl.textContent = 'Initializing speech recognition...';
    progressEl.style.width = '30%';
  } else if (data.includes('CUDA not available')) {
    statusEl.textContent = 'Setting up CPU processing...';
    progressEl.style.width = '50%';
  } else if (data.includes('Whisper model initialized')) {
    statusEl.textContent = 'Model loaded successfully...';
    progressEl.style.width = '70%';
  } else if (data.includes('Uvicorn running on')) {
    statusEl.textContent = 'Setup complete!';
    progressEl.style.width = '100%';
    document.getElementById('continue').style.display = 'inline-block';
  }
});

document.getElementById('continue').addEventListener('click', () => {
  ipcRenderer.send('continue-startup');
});

ipcRenderer.on('update-status', (event, data) => {
  const statusEl = document.getElementById('status');
  const progressEl = document.getElementById('progress');
  
  statusEl.textContent = data.message;
  if (data.error) {
    statusEl.classList.add('error-text');
  } else {
    statusEl.classList.remove('error-text');
  }
  
  if (data.progress) {
    progressEl.style.width = `${data.progress}%`;
  }
});

ipcRenderer.on('setup-complete', () => {
  const statusEl = document.getElementById('status');
  statusEl.textContent = 'Setup complete! Click continue to start.';
  statusEl.classList.remove('error-text');
  document.getElementById('continue').style.display = 'inline-block';
}); 