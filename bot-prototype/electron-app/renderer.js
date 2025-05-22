// Development commit 0
// This will be used later to update the status window
const { ipcRenderer } = require('electron');

// Text streaming speed constants
const TEXT_STREAM_SPEEDS = {
    INSTANT: 0,
    FAST: 70,      // 30% faster than regular
    REGULAR: 100,
    SLOW: 130,     // 30% slower than regular
    ACTION_PLAN: 75
};

// Add these at the top with other variables
let audioContext = null;
let analyser = null;
let animationFrameId = null;
let mediaStream = null;
let voiceAnimationActive = false;

// Add platform detection function
function getPlatform() {
  // In renderer process, we need to use navigator.platform
  // since process.platform is not directly available
  if (navigator.platform.includes('Mac')) {
    return 'darwin';
  } else if (navigator.platform.includes('Win')) {
    return 'win32';
  } else if (navigator.platform.includes('Linux')) {
    return 'linux';
  }
  return 'unknown';
}

// Add debounce function at the top
function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

// Update the debounce wait time to be longer
const debouncedWindowResize = debounce((dimensions) => {
  if (typeof dimensions === 'number') {
    // Legacy support for height-only updates
    ipcRenderer.send('content-size-changed', { width: 400, height: dimensions });
  } else {
    ipcRenderer.send('content-size-changed', dimensions);
  }
}, 250); // Increased debounce timeout

// Update the updateWindowSize function to use dimensions object
function updateWindowSize() {
  ipcRenderer.send('log', `[WindowSize] updateWindowSize function called`);
  
  // Check if in minimal mode
  const minimalMode = localStorage.getItem('minimalMode') === 'true';
  if (minimalMode) {
    ipcRenderer.send('log', `[WindowSize] Skipping resize - minimal mode is active`);
    return;
  }
  
  const transcript = document.getElementById('transcript');
  const container = document.querySelector('.container');
  
  if (!transcript.children.length) {
    ipcRenderer.send('log', `[WindowSize] No content to resize for`);
    return; // Don't resize if no content
  }
  
  // Always use at least the standard window height
  const contentHeight = Math.max(200, transcript.scrollHeight + 40); // Add padding
  ipcRenderer.send('log', `[WindowSize] Content height: ${contentHeight}px`);
  
  // Update body dimensions immediately for visual feedback
  document.body.style.width = '400px';
  document.body.style.height = `${contentHeight}px`;
  
  // Debounce the actual window resize with both dimensions
  debouncedWindowResize({ width: 400, height: contentHeight });
  
  // Ensure container is visible
  container.style.display = 'flex';
  container.style.opacity = '1';
  transcript.classList.add('visible');
  transcript.style.opacity = '1';
}

// Ensure DOM is loaded before adding event listeners
document.addEventListener('DOMContentLoaded', () => {
  ipcRenderer.send('log', 'DOM loaded, initializing UI...');
  const closeButton = document.getElementById('close-button');
  const settingsButton = document.getElementById('settings-button');
  
  // Add platform class to body
  const platform = getPlatform();
  document.body.classList.add(platform);
  ipcRenderer.send('log', `[Platform] Added ${platform} class to body`);
  
  // Initialize voice animation
  ipcRenderer.send('log', '[Init] Setting up voice animation...');

  ipcRenderer.send('log', '[Init] Voice animation setup complete');
  
  // Add minimal mode handler
  ipcRenderer.on('minimal-mode-changed', (event, isMinimal) => {
    if (isMinimal) {
      document.body.classList.add('minimal-mode');
    } else {
      document.body.classList.remove('minimal-mode');
    }
  });

  // Check if we're in minimal mode on startup
  const isMinimal = localStorage.getItem('minimalMode') === 'true';
  if (isMinimal) {
    document.body.classList.add('minimal-mode');
  }
  
  // Check DOM structure
  const container = document.querySelector('.container');
  const mainContent = document.getElementById('main-content');
  
  ipcRenderer.send('log', `[DOM] Container element found: ${container !== null}`);
  ipcRenderer.send('log', `[DOM] Main content element found: ${mainContent !== null}`);
  
  if (container) {
    ipcRenderer.send('log', `[DOM] Container classes: ${container.className}`);
    ipcRenderer.send('log', `[DOM] Container ID: ${container.id}`);
  }
  
  // Log all clicks on the document to see if events are being captured
  document.addEventListener('click', (e) => {
    ipcRenderer.send('log', `Click detected at (${e.clientX}, ${e.clientY})`);
    ipcRenderer.send('log', `Clicked element: ${e.target.id || 'no-id'}`);
  });
  
  if (closeButton) {
    // Make sure the close button is clickable
    closeButton.style.pointerEvents = 'auto';
    ipcRenderer.send('log', 'Close button found and configured');
    
    closeButton.addEventListener('click', (e) => {
      e.stopPropagation();  // Prevent event bubbling
      ipcRenderer.send('log', 'Close button clicked');
      // Reset everything to initial state
      resetUI();
      ipcRenderer.send('hide-window');
    });
  } else {
    ipcRenderer.send('log-error', 'Close button not found');
  }

  // Add settings button click handler
  if (settingsButton) {
    ipcRenderer.send('log', 'Settings button found, configuring click handler');
    settingsButton.style.pointerEvents = 'auto';  // Ensure it's clickable
    settingsButton.addEventListener('click', () => {
      ipcRenderer.send('log', '[Settings] Opening settings window');
      ipcRenderer.send('open-settings');
    });
  } else {
    ipcRenderer.send('log-error', 'Settings button not found');
  }

  // Add settings menu functionality
  const generateActionPlanToggle = document.getElementById('generate-action-plan-toggle');
  const showActionPlanToggle = document.getElementById('show-action-plan-toggle');
  const executeActionPlanToggle = document.getElementById('execute-action-plan-toggle');
  const autoCopyToggle = document.getElementById('auto-copy-toggle');
  const showContentToggle = document.getElementById('show-content-toggle');
  const plannerTypeSelect = document.getElementById('planner-type');
  const apiKeyInput = document.getElementById('api-key');
  const apiKeyLabel = document.getElementById('api-key-label');
  
  // Get parent elements for disabling (with null checks)
  const showActionPlanItem = showActionPlanToggle?.closest('.settings-item');
  const executeActionPlanItem = executeActionPlanToggle?.closest('.settings-item');
  
  // Function to update dependent toggles
  function updateDependentToggles(generateEnabled) {
    // Only proceed if elements exist
    if (!showActionPlanItem || !executeActionPlanItem || !showActionPlanToggle || !executeActionPlanToggle) {
      return;
    }
    
    // Update disabled state
    [showActionPlanItem, executeActionPlanItem].forEach(item => {
      if (generateEnabled) {
        item.classList.remove('disabled');
      } else {
        item.classList.add('disabled');
        // Uncheck the toggles when disabled
        const toggle = item.querySelector('input[type="checkbox"]');
        if (toggle) {
          toggle.checked = false;
        }
      }
    });
    
    // Send updated preferences
    ipcRenderer.send('ws-message', {
      type: 'update_preferences',
      preferences: {
        generateActionPlan: generateEnabled,
        showActionPlan: generateEnabled && showActionPlanToggle.checked,
        executeActionPlan: generateEnabled && executeActionPlanToggle.checked
      }
    });
  }
  
  // Get current states from localStorage
  const generateActionPlan = localStorage.getItem('generateActionPlan') === 'true';
  const showActionPlan = localStorage.getItem('showActionPlan') === 'true';
  const executeActionPlan = localStorage.getItem('executeActionPlan') === 'true';
  const showContent = localStorage.getItem('showContent') === 'true';
  const pasteBehavior = localStorage.getItem('pasteBehavior') || 'copy';
  const isMinimalMode = localStorage.getItem('minimalMode') === 'true';
  
  ipcRenderer.send('log', `[Init] Initial state - showContent: ${showContent}, pasteBehavior: ${pasteBehavior}, minimalMode: ${isMinimalMode}`);
  
  // Set initial states (with null checks)
  if (generateActionPlanToggle) generateActionPlanToggle.checked = generateActionPlan;
  if (showActionPlanToggle) showActionPlanToggle.checked = showActionPlan;
  if (executeActionPlanToggle) executeActionPlanToggle.checked = executeActionPlan;
  if (showContentToggle) showContentToggle.checked = showContent;
  if (autoCopyToggle) autoCopyToggle.checked = localStorage.getItem('autoCopy') === 'true';
  
  ipcRenderer.send('log', `[Init] Toggle states set - showContentToggle: ${showContentToggle.checked}`);
  
  // Apply content visibility based on saved preference
  if (showContent) {
    ipcRenderer.send('log', `[Init] Showing content area based on saved preference`);
    logClassChange(mainContent, 'add', 'content-enabled');
  } else {
    ipcRenderer.send('log', `[Init] Hiding content area based on saved preference`);
    logClassChange(mainContent, 'remove', 'content-enabled');
  }
  
  // Load saved auto-copy preference
  const autoCopy = localStorage.getItem('autoCopy') === 'true';
  autoCopyToggle.checked = autoCopy;
  
  // Load saved settings
  const savedPlannerType = localStorage.getItem('plannerType') || 'tavily';
  const savedApiKey = localStorage.getItem('apiKey') || '';
  
  plannerTypeSelect.value = savedPlannerType;
  apiKeyInput.value = savedApiKey;
  
  // Update API key label based on planner type
  function updateApiKeyLabel() {
    switch(plannerTypeSelect.value) {
      case 'tavily':
        apiKeyLabel.textContent = 'Tavily API Key';
        break;
      case 'perplexity':
        apiKeyLabel.textContent = 'Perplexity API Key';
        break;
      case 'ollama':
        apiKeyLabel.textContent = 'Ollama Server URL';
        break;
    }
  }
  
  updateApiKeyLabel();
  
  // Update initial disabled states
  updateDependentToggles(generateActionPlan);
  
  // Sync initial preferences with server
  ipcRenderer.send('ws-message', {
    type: 'update_preferences',
    preferences: {
      generateActionPlan,
      showActionPlan,
      executeActionPlan
    }
  });
  
  // Handle generate toggle changes
  generateActionPlanToggle.addEventListener('change', (event) => {
    const value = event.target.checked;
    localStorage.setItem('generateActionPlan', value);
    updateDependentToggles(value);
  });
  
  // Handle other toggle changes
  showActionPlanToggle.addEventListener('change', (event) => {
    const value = event.target.checked;
    localStorage.setItem('showActionPlan', value);
    ipcRenderer.send('ws-message', {
      type: 'update_preferences',
      preferences: {
        generateActionPlan: generateActionPlanToggle.checked,
        showActionPlan: value,
        executeActionPlan: executeActionPlanToggle.checked
      }
    });
  });
  
  executeActionPlanToggle.addEventListener('change', (event) => {
    const value = event.target.checked;
    localStorage.setItem('executeActionPlan', value);
    ipcRenderer.send('ws-message', {
      type: 'update_preferences',
      preferences: {
        generateActionPlan: generateActionPlanToggle.checked,
        showActionPlan: showActionPlanToggle.checked,
        executeActionPlan: value
      }
    });
  });
  
  // Handle auto-copy toggle changes
  autoCopyToggle.addEventListener('change', (event) => {
    localStorage.setItem('autoCopy', event.target.checked);
  });
  
  // Handle show content toggle changes
  showContentToggle.addEventListener('change', (event) => {
    const value = event.target.checked;
    localStorage.setItem('showContent', value);
    ipcRenderer.send('log', `[ContentVisibility] Toggle changed to: ${value}`);
    
    // Check if in minimal mode
    const pasteBehavior = localStorage.getItem('pasteBehavior') || 'copy';
    
    // Always apply the class change regardless of minimal mode
    if (value) {
      ipcRenderer.send('log', `[ContentVisibility] Showing content area`);
      logClassChange(mainContent, 'add', 'content-enabled');
    } else {
      ipcRenderer.send('log', `[ContentVisibility] Hiding content area`);
      logClassChange(mainContent, 'remove', 'content-enabled');
    }
    
    // Don't adjust display or height if in minimal mode
    if (pasteBehavior === 'paste-enter') {
      ipcRenderer.send('log', `[ContentVisibility] Not adjusting display/height - pasteBehavior is 'paste-enter'`);
      return;
    }
    
    // Adjust height based on content visibility
    if (value) {
      // Allow a brief moment for the content to render before measuring
      setTimeout(() => {
        const contentHeight = 30 + mainContent.scrollHeight; // 30px for title bar + content height
        ipcRenderer.send('log', `[ContentVisibility] Adjusting height to ${contentHeight}px`);
        document.body.style.height = contentHeight + 'px';
        ipcRenderer.send('content-height-changed', contentHeight);
      }, 50);
    } else {
      document.body.style.height = '30px';
      ipcRenderer.send('log', `[ContentVisibility] Setting height to 30px (toolbar only)`);
      ipcRenderer.send('content-height-changed', 30);
    }
  });
  
  // Handle planner type changes
  plannerTypeSelect.addEventListener('change', (event) => {
    const value = event.target.value;
    localStorage.setItem('plannerType', value);
    updateApiKeyLabel();
    
    // Send to backend
    ipcRenderer.send('ws-message', {
      type: 'update_planner',
      plannerType: value
    });
  });
  
  // Handle API key changes
  apiKeyInput.addEventListener('change', (event) => {
    const value = event.target.value;
    localStorage.setItem('apiKey', value);
    
    // Send to backend
    ipcRenderer.send('ws-message', {
      type: 'update_api_key',
      apiKey: value
    });
  });
  
  // Update settings button click handler to open settings window
  if (settingsButton) {
    settingsButton.addEventListener('click', () => {
      ipcRenderer.send('log', '[Settings] Opening settings window');
      ipcRenderer.send('open-settings');
    });
  }
});

// Add with other state variables
let appStates = {
    recording: false,
    processing: false,
    active: false,
    platform: getPlatform()
};

// Add state management function
function updateAppState(newState) {
    const prevStates = {...appStates};
    Object.assign(appStates, newState);
    
    ipcRenderer.send('log', `[AppState] Changed: ${JSON.stringify({
        from: prevStates,
        to: appStates
    })}`);

    const indicator = document.getElementById('recording-indicator');
    
    // Processing state UI
    if (appStates.processing && !indicator.classList.contains('processing')) {
        indicator.classList.add('processing');
    } else if (!appStates.processing && indicator.classList.contains('processing')) {
        indicator.classList.remove('processing');
    }
    
    // Platform-specific cleanup
    if (appStates.platform === 'darwin' && !appStates.processing) {
        clearVoiceAnimation();
    }
}

function updateStatus(message) {
  // No longer updating status text
}

function toggleRecording(active) {
    updateAppState({
        recording: active,
        processing: active
    });
    ipcRenderer.send('log', `[Recording] toggleRecording called with active=${active}`);
  
    const indicator = document.getElementById('recording-indicator');
    const transcript = document.getElementById('transcript');
    const container = document.querySelector('.container');
    const settingsMenu = document.getElementById('settings-menu');
    const minimalMode = localStorage.getItem('minimalMode') === 'true';
  
    if (!indicator || !transcript || !container) {
      ipcRenderer.send('log-error', 'Required DOM elements not found');
      return;
    }
  
    if (active) {
      // Start recording state
      indicator.classList.remove('processing', 'complete');
      indicator.classList.add('active');
      indicator.style.width = '6px';  // Reset to base width
      
      // Hide container and transcript during recording
      container.style.display = 'none';
      transcript.classList.remove('visible');
      transcript.style.opacity = '0';
      
      // Clear previous transcript
      transcript.innerHTML = '';
      
      // Set initial window size based on mode
      if (minimalMode) {
        document.body.style.height = '30px';
        debouncedWindowResize(30);
      } else {
        // Keep consistent 400px width in normal mode
        document.body.style.width = '400px';
        document.body.style.height = '30px';
        ipcRenderer.send('content-size-changed', { width: 400, height: 30 });
      }
    } else {
      // Stop recording state - show processing
      indicator.classList.remove('active', 'complete');
      indicator.classList.add('processing');
      
      // Reset styles
      indicator.style.width = '6px';
      indicator.style.background = '';
      indicator.style.filter = '';
    }
  
    // Don't affect settings menu interaction
    if (settingsMenu) {
      settingsMenu.style.pointerEvents = 'auto';
    }
  
    ipcRenderer.send('log', `[Recording] toggleRecording completed`);
}

// Listen for status updates from the main process
ipcRenderer.on('status-update', (event, message) => {
  updateStatus(message);
});

ipcRenderer.on('toggle-orb', (event, active) => {
  toggleRecording(active);
});

// Example usage:
// updateStatus('Recording started...');

// Function to reset UI to initial state
function resetUI() {
    updateAppState({
        recording: false,
        processing: false,
        active: false
    });
    ipcRenderer.send('log', `[UI] resetUI function called`);
  
    // Stop recording if active
    const indicator = document.getElementById('recording-indicator');
    if (indicator.classList.contains('active')) {
      ipcRenderer.send('log', 'Stopping recording before closing');
      ipcRenderer.send('stop-recording');
    }
    // Reset recording indicator
    indicator.classList.remove('active');
  
    // Clear transcript before hiding
    const transcript = document.getElementById('transcript');
    transcript.innerHTML = '';
    transcript.classList.remove('visible');
    transcript.style.opacity = '0';  // Ensure it's fully hidden
  
    // Add back empty copy button
    const copyButton = document.createElement('button');
    copyButton.id = 'copy-button';
    copyButton.className = 'copy-button';
    copyButton.textContent = 'Copy';
    transcript.appendChild(copyButton);
  
    ipcRenderer.send('log', `[UI] resetUI function completed`);
}

// Add handler for when processing is complete
ipcRenderer.on('processing-complete', () => {
    updateAppState({
        processing: false,
        active: false
    });
    const indicator = document.getElementById('recording-indicator');
    indicator.classList.remove('processing');
});

function getTextSpeed() {
    const speed = localStorage.getItem('textSpeed') || 'regular';
    switch (speed) {
        case 'instant':
            return TEXT_STREAM_SPEEDS.INSTANT;
        case 'fast':
            return TEXT_STREAM_SPEEDS.FAST;
        case 'slow':
            return TEXT_STREAM_SPEEDS.SLOW;
        default:
            return TEXT_STREAM_SPEEDS.REGULAR;
    }
}

// Function to stream text with animation
function streamText(text, element, speed = getTextSpeed()) {
    return new Promise((resolve) => {
        // For instant speed, skip animation
        if (speed === TEXT_STREAM_SPEEDS.INSTANT) {
            element.textContent = text;
            resolve();
            return;
        }

        const words = text.split(' ');
        let index = 0;
        element.textContent = '';
        
        function addWord() {
            if (index < words.length) {
                const span = document.createElement('span');
                span.textContent = words[index] + ' ';
                element.appendChild(span);
                
                // Force browser reflow
                span.offsetHeight;
                
                // Add visible class in next frame
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        span.classList.add('visible');
                        // Smooth scroll without triggering resize
                        span.scrollIntoView({ behavior: 'smooth', block: 'end' });
                        
                        // Check if content exceeds current dimensions
                        const container = document.querySelector('.container');
                        if (container && !localStorage.getItem('minimalMode') === 'true') {
                            const contentHeight = 30 + container.scrollHeight;
                            if (contentHeight > 200) {
                                document.body.style.height = `${contentHeight}px`;
                                debouncedWindowResize({ width: 400, height: contentHeight });
                            }
                        }
                    });
                });
                
                index++;
                setTimeout(addWord, speed);
            } else {
                resolve();
            }
        }
        
        addWord();
    });
}

// Update the updateWindowSize function
function updateWindowSize() {
  ipcRenderer.send('log', `[WindowSize] updateWindowSize function called`);
  
  // Check if in minimal mode
  const minimalMode = localStorage.getItem('minimalMode') === 'true';
  if (minimalMode) {
    ipcRenderer.send('log', `[WindowSize] Skipping resize - minimal mode is active`);
    return;
  }
  
  requestAnimationFrame(() => {
    const transcript = document.getElementById('transcript');
    const container = document.querySelector('.container');
    
    if (!transcript.children.length) {
      ipcRenderer.send('log', `[WindowSize] No content to resize for`);
      return; // Don't resize if no content
    }
    
    // Always use at least the standard window height
    const contentHeight = Math.max(200, transcript.scrollHeight + 40); // Add padding
    ipcRenderer.send('log', `[WindowSize] Content height: ${contentHeight}px`);
    
    // Always trigger the resize to ensure proper display
    document.body.style.height = `${contentHeight}px`;
    ipcRenderer.send('content-height-changed', contentHeight);
    
    // Ensure container is visible
    container.style.display = 'flex';
    container.style.opacity = '1';
    transcript.classList.add('visible');
    transcript.style.opacity = '1';
  });
}

// Remove the observer and replace with more specific update triggers
const observer = new MutationObserver((mutations) => {
  // Only trigger resize if content was added (not just attributes changed)
  if (mutations.some(mutation => mutation.addedNodes.length > 0)) {
    setTimeout(updateWindowSize, 100); // Small delay to let content settle
  }
});

// Start observing the transcript element for content changes
observer.observe(document.getElementById('transcript'), {
  childList: true,
  subtree: true,
  characterData: true
});

// Add proper event handlers for the UI updates
ipcRenderer.on('error', (event, message) => {
  console.error('Error:', message);
});

ipcRenderer.on('update-status', (event, message) => {
  console.log('Status update:', message);
});

// Update the action plan handler to respect show preference
ipcRenderer.on('action-plan-ready', async (event, plan) => {
  // Check if action plans should be shown
  const showActionPlan = localStorage.getItem('showActionPlan') !== 'false';
  if (!showActionPlan) return;
  
  const transcript = document.getElementById('transcript');
  const minimalMode = localStorage.getItem('minimalMode') === 'true';
  
  // Create action plan section
  const actionPlanSection = document.createElement('div');
  actionPlanSection.className = 'action-plan-section';
  actionPlanSection.style.opacity = '1';
  
  // Add content container
  const content = document.createElement('div');
  content.className = 'action-plan-content';
  actionPlanSection.appendChild(content);
  
  // Add to transcript immediately
  transcript.appendChild(actionPlanSection);
  
  // Stream the text with animation (faster 15ms speed)
  if (plan && plan.answer) {
    await streamText(plan.answer, content, TEXT_STREAM_SPEEDS.ACTION_PLAN);
    
    // Add completion pulse
    const indicator = document.getElementById('recording-indicator');
    indicator.classList.add('complete');
    setTimeout(() => {
      indicator.classList.remove('complete');
    }, 1000);
  } else {
    console.error('Invalid action plan received:', plan);
  }
  
  // Update window size after animation completes
  updateWindowSize();
  
  // Update body state if in minimal mode
  if (minimalMode) {
    document.body.classList.remove('processing');
    document.body.classList.add('complete');
    setTimeout(() => {
      document.body.classList.remove('complete');
    }, 1500); // Duration of the complete state
  }
});

// Add near other IPC handlers
// Enhanced autopaste result handler
ipcRenderer.on('autopaste-result', (event, result) => {
  const copyButton = document.querySelector('.copy-button');
  if (!copyButton) return;
  
  ipcRenderer.send('log', `[AutoPaste] Received paste result: ${JSON.stringify(result)}`);

  const originalCopyButtonHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
    </svg>
  `;

  if (result.success) {
    // Show success state
    copyButton.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="20 6 9 17 4 12"></polyline>
      </svg>
    `;
    copyButton.classList.add('copied');
    
    // Check if paste operation was performed
    const pasteBehavior = localStorage.getItem('pasteBehavior') || 'copy';
    if (pasteBehavior === 'copy') {
      copyButton.title = 'Text copied to clipboard';
    } else if (pasteBehavior === 'paste') {
      copyButton.title = 'Text copied and pasted';
    } else if (pasteBehavior === 'paste-enter') {
      copyButton.title = 'Text copied, pasted, and Enter pressed';
    }
    
    ipcRenderer.send('log', `[AutoPaste] Success with behavior: ${pasteBehavior}`);
  } else {
    // Show error state with more detailed info
    copyButton.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="12" r="10"></circle>
        <line x1="12" y1="8" x2="12" y2="12"></line>
        <line x1="12" y1="16" x2="12.01" y2="16"></line>
      </svg>
    `;
    copyButton.classList.add('error');
    copyButton.title = result.error || 'Auto-paste failed. Text copied to clipboard.';
    ipcRenderer.send('log', `[AutoPaste] Failed: ${result.error || 'Unknown error'}`);
  }

  // Reset button state after delay
  setTimeout(() => {
    copyButton.innerHTML = originalCopyButtonHTML;
    copyButton.classList.remove('copied', 'error');
    copyButton.title = 'Copy to clipboard';
  }, 2000);
});

// Reset UI state when stopping recording or leaving minimal mode
function resetUIState() {
    updateAppState({
        recording: false,
        processing: false
    });
    ipcRenderer.send('log', `[UI] resetUIState function called`);
  
    const container = document.querySelector('.container');
    const mainContent = document.getElementById('main-content');
    const transcript = document.getElementById('transcript');
  
    // Check if content should be visible based on saved preference
    const showContent = localStorage.getItem('showContent') === 'true';
    const minimalMode = localStorage.getItem('minimalMode') === 'true';
  
    ipcRenderer.send('log', `[ContentVisibility] In resetUIState - showContent=${showContent}, minimalMode=${minimalMode}`);
  
    // Always apply the content-enabled class based on preference
    if (showContent) {
      ipcRenderer.send('log', `[ContentVisibility] Adding content-enabled class in resetUIState`);
      logClassChange(mainContent, 'add', 'content-enabled');
    } else {
      ipcRenderer.send('log', `[ContentVisibility] Removing content-enabled class in resetUIState`);
      logClassChange(mainContent, 'remove', 'content-enabled');
    }
  
    // Only adjust container display if not in minimal mode
    if (!minimalMode) {
      ipcRenderer.send('log', '[MinimalMode] Resetting UI state - container display: flex');
      container.style.display = 'flex';
      
      // Only resize if we have content and showContent is true
      if (showContent && transcript.children.length > 0) {
        setTimeout(() => updateWindowSize(), 100);
      } else {
        // Set height to just show the title bar
        document.body.style.height = '30px';
        ipcRenderer.send('log', `[ContentVisibility] Setting height to 30px (toolbar only) in resetUIState`);
        debouncedWindowResize(30);
      }
    } else {
      // In minimal mode, keep container hidden and height at 30px
      ipcRenderer.send('log', '[MinimalMode] Keeping minimal mode in resetUIState');
      container.style.display = 'none';
      document.body.style.height = '30px';
      debouncedWindowResize(30);
    }
  
    ipcRenderer.send('log', `[UI] resetUIState function completed`);
}

// Update the transcription handler to avoid duplicate resizes
ipcRenderer.on('transcription-complete', async (event, data) => {
    ipcRenderer.send('log', `[Transcription] Transcription complete event received`);
    
    // Get minimal mode setting
    const minimalMode = localStorage.getItem('minimalMode') === 'true';
    const forceShowContent = localStorage.getItem('showContent') === 'true';
    
    ipcRenderer.send('log', `[Transcription] Processing transcription - minimalMode: ${minimalMode}, forceShowContent: ${forceShowContent}`);
    
    // Process transcription
    const transcriptElement = document.getElementById('transcript');
    const mainContent = document.getElementById('main-content');
    const container = document.querySelector('.container');
    
    // Reset any previous transcript content
    if (transcriptElement) {
        const existingSection = document.getElementById('transcript-section');
        if (existingSection) {
            transcriptElement.removeChild(existingSection);
        }
        
        const existingCopyButton = document.querySelector('.copy-button');
        if (existingCopyButton) {
            transcriptElement.removeChild(existingCopyButton);
        }
    }
    
    // Only show content if not in minimal mode or force show content is enabled
    if (!minimalMode || forceShowContent) {
        ipcRenderer.send('log', `[Transcription] Showing container in full mode after transcription`);
        
        // Show main content (transcript area)
        if (container) {
            container.style.display = 'flex';
        }
        
        if (mainContent) {
            // Use class instead of direct style for smoother transitions
            logClassChange(mainContent, 'add', 'content-enabled');
        }
        
        // Create transcript section
        const transcriptSection = document.createElement('div');
        transcriptSection.id = 'transcript-section';
        transcriptSection.className = 'transcript-section';
        transcriptSection.textContent = data.transcript || '';
        
        // Create copy button
        const copyButton = createCopyButton();
        
        // Add elements to transcript container
        if (transcriptElement) {
            transcriptElement.appendChild(copyButton);
            transcriptElement.appendChild(transcriptSection);
        }
        
        // Resize window based on content
        updateWindowSize();
    }
    
    // Auto-copy to clipboard and auto-paste handling
    const pasteBehavior = localStorage.getItem('pasteBehavior') || 'copy';
    ipcRenderer.send('log', `[Transcription] Auto-handling with pasteBehavior: ${pasteBehavior}`);
    
    // Forward to main process to handle clipboard and paste operation
    ipcRenderer.send('handle-transcription', {
        transcript: data.transcript,
        pasteBehavior: pasteBehavior,
        minimalMode: minimalMode
    });
    
    // Stop recording animation
    stopVoiceAnimation();
});

// Add this to handle copy button clicks
document.addEventListener('click', (event) => {
  if (event.target.closest('.copy-button')) {
    const transcript = document.getElementById('transcript');
    const text = transcript.textContent.trim();
    if (text) {
      navigator.clipboard.writeText(text);
      const button = event.target.closest('.copy-button');
      button.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
      `;
      button.classList.add('copied');
      setTimeout(() => {
        button.innerHTML = `
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
          </svg>
        `;
        button.classList.remove('copied');
      }, 2000);
    }
  }
});

// Update the copy button creation in both handlers
function createCopyButton() {
  const copyButton = document.createElement('button');
  copyButton.id = 'copy-button';
  copyButton.className = 'copy-button';
  
  // Create minimal copy icon using SVG
  copyButton.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
    </svg>
  `;
  return copyButton;
}

// Update the extractBrowserResultText function
function extractBrowserResultText(result) {
    if (!result) return null;
    
    try {
        if (typeof result.message === 'string') {
            // First try to parse the message as JSON
            const parsed = JSON.parse(result.message);
            
            if (parsed.result && parsed.result.repr) {
                // Look for the last ActionResult with is_done=True
                const match = parsed.result.repr.match(/ActionResult\(is_done=True,\s*extracted_content='([^']+)'/);
                if (match) {
                    return match[1];
                }
            }
        }
    } catch (e) {
        console.log('Error parsing browser result:', e);
        // If JSON parsing fails, try direct regex on the string
        const finalResultMatch = result.message.match(/ActionResult\(is_done=True,\s*extracted_content='([^']+)'/);
        if (finalResultMatch) {
            return finalResultMatch[1];
        }
    }
    
    // Fallback to original message if parsing fails
    return typeof result.message === 'string' ? result.message : 'Action completed';
}

// Update the browser action results handler
ipcRenderer.on('ws-message', (event, message) => {
    try {
        const data = JSON.parse(message);
        const minimalMode = localStorage.getItem('minimalMode') === 'true';
        
        // Handle browser action complete message
        if (data.status === 'browser_action_complete') {
            const transcript = document.getElementById('transcript');
            
            // Create browser result section
            const resultSection = document.createElement('div');
            resultSection.className = 'browser-result-section';
            if (data.result.status === 'error') {
                resultSection.classList.add('browser-result-error');
            }
            
            // Create header
            const header = document.createElement('div');
            header.className = 'browser-result-header';
            
            const title = document.createElement('span');
            title.className = 'browser-result-title';
            title.textContent = data.result.status === 'error' ? 'Error' : 'Browser Action Result';
            
            header.appendChild(title);
            resultSection.appendChild(header);
            
            // Add content container
            const content = document.createElement('div');
            content.className = 'browser-result-content';
            resultSection.appendChild(content);
            
            // Add to transcript with initial opacity 0
            resultSection.style.opacity = '0';
            transcript.appendChild(resultSection);
            
            // Extract and display the result text
            const resultText = extractBrowserResultText(data.result);
            if (resultText) {
                streamText(resultText, content, TEXT_STREAM_SPEEDS.ACTION_PLAN);
            }
            
            // Add GIF if available
            if (data.result.details && data.result.details.gif_path) {
                const gif = document.createElement('img');
                gif.className = 'browser-result-gif';
                gif.src = data.result.details.gif_path;
                gif.alt = 'Browser Action Recording';
                resultSection.appendChild(gif);
            }
            
            // Fade in the result section
            requestAnimationFrame(() => {
                resultSection.style.opacity = '1';
                scrollToLatestContent();
            });
            
            // Update window size once at the end
            updateWindowSize();
            
            // Update body state if in minimal mode
            if (minimalMode) {
                document.body.classList.remove('processing');
                document.body.classList.add('complete');
                setTimeout(() => {
                    document.body.classList.remove('complete');
                }, 1500); // Duration of the complete state
            }
        }
    } catch (error) {
        console.error('Error handling WebSocket message:', error);
    }
});

// Update the window-shown handler to be more robust
ipcRenderer.on('window-shown', () => {
  ipcRenderer.send('log', `[ContentVisibility] Window shown event received`);
  
  // Get the toggle elements
  const generateActionPlanToggle = document.getElementById('generate-action-plan-toggle');
  const showActionPlanToggle = document.getElementById('show-action-plan-toggle');
  const executeActionPlanToggle = document.getElementById('execute-action-plan-toggle');
  const autoCopyToggle = document.getElementById('auto-copy-toggle');
  const showContentToggle = document.getElementById('show-content-toggle');
  const mainContent = document.getElementById('main-content');
  
  // Get current states from localStorage
  const generateActionPlan = localStorage.getItem('generateActionPlan') === 'true';
  const showActionPlan = localStorage.getItem('showActionPlan') === 'true';
  const executeActionPlan = localStorage.getItem('executeActionPlan') === 'true';
  const showContent = localStorage.getItem('showContent') === 'true';
  const pasteBehavior = localStorage.getItem('pasteBehavior') || 'copy';
  const isMinimalMode = localStorage.getItem('minimalMode') === 'true';
  
  ipcRenderer.send('log', `[ContentVisibility] Window shown - showContent=${showContent}, pasteBehavior=${pasteBehavior}, minimalMode=${isMinimalMode}`);
  
  // Update UI to match stored preferences
  generateActionPlanToggle.checked = generateActionPlan;
  showActionPlanToggle.checked = showActionPlan;
  executeActionPlanToggle.checked = executeActionPlan;
  showContentToggle.checked = showContent;
  autoCopyToggle.checked = localStorage.getItem('autoCopy') === 'true';
  
  // Apply content visibility based on saved preference first
  if (showContent) {
    ipcRenderer.send('log', `[ContentVisibility] Showing content area based on saved preference`);
    logClassChange(mainContent, 'add', 'content-enabled');
    
    // Only adjust container display if not in minimal mode
    if (pasteBehavior !== 'paste-enter') {
      const container = document.querySelector('.container');
      container.style.display = 'flex';
      
      // Adjust window height based on content
      const contentHeight = 30 + mainContent.scrollHeight; // 30px for title bar + content height
      ipcRenderer.send('log', `[ContentVisibility] Setting height to ${contentHeight}px`);
      document.body.style.height = contentHeight + 'px';
      ipcRenderer.send('content-height-changed', contentHeight);
    }
  } else {
    ipcRenderer.send('log', `[ContentVisibility] Hiding content area based on saved preference`);
    logClassChange(mainContent, 'remove', 'content-enabled');
    
    // Set height to just show the title bar
    document.body.style.height = '30px';
    ipcRenderer.send('log', `[ContentVisibility] Setting height to 30px (toolbar only)`);
    ipcRenderer.send('content-height-changed', 30);
  }
  
  // Apply minimal mode if in minimal mode or paste-enter is enabled
  if (isMinimalMode || pasteBehavior === 'paste-enter') {
    ipcRenderer.send('log', '[ContentVisibility] Applying minimal mode on window shown (preserving content visibility class)');
    const container = document.querySelector('.container');
    container.style.display = 'none';
    document.body.style.height = '30px';
    ipcRenderer.send('content-height-changed', 30);
  }
  
  // Update dependent toggle states
  updateDependentToggles(generateActionPlan);
  
  // Re-sync with server
  ipcRenderer.send('ws-message', {
    type: 'update_preferences',
    preferences: {
      generateActionPlan,
      showActionPlan,
      executeActionPlan
    }
  });
  
  // Log current state for debugging
  console.log('Window shown, preferences synced:', {
    generateActionPlan,
    showActionPlan,
    executeActionPlan,
    pasteBehavior,
    showContent
  });
});

// Add error handling for WebSocket messages
ipcRenderer.on('ws-message', (event, message) => {
  const data = JSON.parse(message);
  if (data.status === 'error') {
    // Show error in UI
    const transcript = document.getElementById('transcript');
    const errorDiv = document.createElement('div');
    errorDiv.className = 'error-message';
    errorDiv.textContent = data.message;
    transcript.appendChild(errorDiv);
    
    // If it's an API key error, open settings
    if (data.message.includes('API key required')) {
      ipcRenderer.send('open-settings');
    }
  }
  // ... rest of message handling
});

// Update the scrollToLatestContent function
function scrollToLatestContent() {
    const transcript = document.getElementById('transcript');
    const lastChild = transcript.lastElementChild;
    if (lastChild) {
        // Scroll the section itself, not the whole transcript
        if (lastChild.classList.contains('action-plan-section') || 
            lastChild.classList.contains('browser-result-section')) {
            lastChild.scrollTop = lastChild.scrollHeight;
        }
    }
}

// Add this function to handle the voice animation
function setupVoiceAnimation() {
  ipcRenderer.send('log', `[VoiceAnimation] Setting up voice animation`);
  
  const recordingIndicator = document.getElementById('recording-indicator');
  
  function animate() {
    if (!analyser) return;
    
    const dataArray = new Float32Array(analyser.frequencyBinCount);
    analyser.getFloatTimeDomainData(dataArray);
    
    // Calculate audio energy with smoothing
    const rawEnergy = dataArray.reduce((acc, val) => acc + Math.abs(val), 0) / dataArray.length;
    this.energyHistory = this.energyHistory || new Array(5).fill(0);
    this.energyHistory.push(rawEnergy * 11); // Slightly increased multiplier
    this.energyHistory.shift();
    const energy = Math.min(1.0, this.energyHistory.reduce((acc, val) => acc + val) / this.energyHistory.length); // Clamp energy to max 1.0
    
    const isMinimal = document.body.classList.contains('minimal-mode');
    
    if (isMinimal) {
      // Only apply styles if body has 'active' class
      if (document.body.classList.contains('active')) { 
        // In minimal mode - make the bottom border glow reactive
        const minBorderWidth = 1;
        const maxBorderWidth = 4; 
        const borderWidth = minBorderWidth + (maxBorderWidth - minBorderWidth) * energy;
        
        const minGlowSize1 = 5;  // Reduced min
        const maxGlowSize1 = 30; // Increased max
        const glowSize1 = minGlowSize1 + (maxGlowSize1 - minGlowSize1) * energy;
        
        const minGlowSize2 = 10; // Reduced min
        const maxGlowSize2 = 60; // Increased max
        const glowSize2 = minGlowSize2 + (maxGlowSize2 - minGlowSize2) * energy;

        const minGlowSize3 = 20; // Reduced min
        const maxGlowSize3 = 90; // Increased max
        const glowSize3 = minGlowSize3 + (maxGlowSize3 - minGlowSize3) * energy;
        
        const minOpacity1 = 0.3; // Reduced min
        const maxOpacity1 = 0.9; // Increased max
        const opacity1 = minOpacity1 + (maxOpacity1 - minOpacity1) * energy;

        const minOpacity2 = 0.2;
        const maxOpacity2 = 0.7;
        const opacity2 = minOpacity2 + (maxOpacity2 - minOpacity2) * energy;

        const minOpacity3 = 0.1;
        const maxOpacity3 = 0.4;
        const opacity3 = minOpacity3 + (maxOpacity3 - minOpacity3) * energy;
      
        document.body.style.borderBottomWidth = `${borderWidth}px`;
        document.body.style.boxShadow = `
          0 1px ${glowSize1}px rgba(139, 92, 246, ${opacity1}),
          0 0 ${glowSize2}px rgba(139, 92, 246, ${opacity2}),
          0 0 ${glowSize3}px rgba(139, 92, 246, ${opacity3})
        `;
      }
    } else {
      // In regular mode - pulse red dot brightness
      const recordingIndicator = document.getElementById('recording-indicator');
      if (!recordingIndicator || !recordingIndicator.classList.contains('active')) return;
      
      const minBrightness = 1.0;
      const maxBrightness = 2.5;
      const brightness = minBrightness + (maxBrightness - minBrightness) * energy;
      
      recordingIndicator.style.filter = `brightness(${brightness})`;
    }
    
    animationFrameId = requestAnimationFrame(animate);
  }

  async function startVoiceAnimation() {
    ipcRenderer.send('log', `[VoiceAnimation] Starting voice animation`);
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioContext = new (window.AudioContext || window.webkitAudioContext)();
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      
      const source = audioContext.createMediaStreamSource(mediaStream);
      source.connect(analyser);
      
      const isMinimal = document.body.classList.contains('minimal-mode');
      if (isMinimal) {
        document.body.classList.add('active');
      } else {
        const recordingIndicator = document.getElementById('recording-indicator');
        if (recordingIndicator) {
          recordingIndicator.classList.remove('processing', 'complete');
          recordingIndicator.classList.add('active');
          recordingIndicator.style.filter = 'none';
        }
      }
      
      animate();
      ipcRenderer.send('log', `[VoiceAnimation] Voice animation started successfully`);
    } catch (error) {
      ipcRenderer.send('log-error', `[VoiceAnimation] Error accessing microphone: ${error.message}`);
      console.error('Error accessing microphone:', error);
    }
  }

  function stopVoiceAnimation() {
    ipcRenderer.send('log', `[VoiceAnimation] Stopping voice animation`);
    
    if (mediaStream) {
      mediaStream.getTracks().forEach(track => track.stop());
      mediaStream = null;
    }
    if (audioContext) {
      audioContext.close();
      audioContext = null;
    }
    if (animationFrameId) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
    
    const isMinimal = document.body.classList.contains('minimal-mode');
    if (isMinimal) {
      document.body.classList.remove('active');
      document.body.style.borderBottomWidth = '';
      document.body.style.boxShadow = '';
      
      // Force a reflow
      document.body.offsetHeight;
      
      document.body.classList.add('processing');
    } else {
      const recordingIndicator = document.getElementById('recording-indicator');
      if (recordingIndicator) {
        recordingIndicator.classList.remove('active');
        recordingIndicator.style.filter = 'none';
        
        // Force a reflow
        recordingIndicator.offsetHeight;
        
        recordingIndicator.classList.add('processing');
      }
    }
    
    ipcRenderer.send('log', `[VoiceAnimation] Voice animation stopped, switched to processing state`);
  }

  // Update the existing toggleRecording function
  const originalToggleRecording = window.toggleRecording;
  window.toggleRecording = function(active) {
    ipcRenderer.send('log', `[VoiceAnimation] Custom toggleRecording called with active=${active}`);
    originalToggleRecording(active);
    
    // Check if minimal mode is enabled
    const minimalMode = localStorage.getItem('minimalMode') === 'true';
    const showContent = localStorage.getItem('showContent') === 'true';
    const container = document.querySelector('.container');
    
    ipcRenderer.send('log', `[VoiceAnimation] Toggle recording (${active}) - minimalMode: ${minimalMode}, showContent: ${showContent}`);
    
    if (active) {
      startVoiceAnimation();
      
      // If minimal mode is enabled, hide the main container completely
      if (minimalMode) {
        ipcRenderer.send('log', '[VoiceAnimation] Entering minimal mode on recording start');
        container.style.display = 'none';
        // Set a fixed height for the window when in minimal mode
        document.body.style.height = '30px'; // Just enough for the toolbar
        ipcRenderer.send('content-height-changed', 30); // Tell main process to resize the window
      } else {
        ipcRenderer.send('log', '[VoiceAnimation] Using full mode on recording start');
        resetUIState();
      }
    } else {
      stopVoiceAnimation();
      // Reset UI state when stopping recording
      if (!minimalMode) {
        ipcRenderer.send('log', '[VoiceAnimation] Resetting to full mode on recording stop');
        resetUIState();
      } else {
        ipcRenderer.send('log', '[VoiceAnimation] Keeping minimal mode on recording stop');
      }
    }
    
    ipcRenderer.send('log', `[VoiceAnimation] Custom toggleRecording completed`);
  };
  
  ipcRenderer.send('log', `[VoiceAnimation] Voice animation setup completed`);
}

// Call setupVoiceAnimation after the DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  setupVoiceAnimation();
  
  // Add minimal mode toggle to settings
  const settingsMenu = document.getElementById('settings-menu');
  if (settingsMenu) {
    const minimalModeItem = document.createElement('div');
    minimalModeItem.className = 'settings-item';
    minimalModeItem.innerHTML = `
      <label class="toggle-label">
        <span>Minimal Mode</span>
        <input type="checkbox" id="minimal-mode-toggle">
        <span class="toggle-slider"></span>
      </label>
    `;
    settingsMenu.appendChild(minimalModeItem);
    
    // Set initial state
    const minimalModeToggle = document.getElementById('minimal-mode-toggle');
    const initialState = localStorage.getItem('minimalMode') === 'true';
    minimalModeToggle.checked = initialState;
    ipcRenderer.send('log', `[MinimalMode] Initial minimal mode state: ${initialState}`);
    
    // Add listener
    minimalModeToggle.addEventListener('change', (event) => {
      const newState = event.target.checked;
      ipcRenderer.send('log', `[MinimalMode] Minimal mode toggled to: ${newState}`);
      localStorage.setItem('minimalMode', newState);
      
      // Apply mode change immediately if window is visible
      const container = document.querySelector('.container');
      if (newState) {
        ipcRenderer.send('log', '[MinimalMode] Applying minimal mode after toggle');
        container.style.display = 'none';
        document.body.style.height = '30px';
        ipcRenderer.send('content-height-changed', 30);
      } else {
        ipcRenderer.send('log', '[MinimalMode] Applying full mode after toggle');
        resetUIState();
      }
    });
  }
});

// Add cleanup on window unload
window.addEventListener('unload', () => {
  if (mediaStream) {
    mediaStream.getTracks().forEach(track => track.stop());
  }
  if (audioContext) {
    audioContext.close();
  }
  if (animationFrameId) {
    cancelAnimationFrame(animationFrameId);
  }
});

// Helper function to log class changes
function logClassChange(element, action, className) {
  if (!element) {
    ipcRenderer.send('log-error', `[CSS] Cannot ${action} class '${className}' - element is null`);
    return;
  }
  
  const beforeClasses = element.className;
  if (action === 'add') {
    element.classList.add(className);
  } else if (action === 'remove') {
    element.classList.remove(className);
  } else if (action === 'toggle') {
    element.classList.toggle(className);
  }
  const afterClasses = element.className;
  
  ipcRenderer.send('log', `[CSS] ${action} class '${className}' on ${element.id || element.tagName}`);
  ipcRenderer.send('log', `[CSS] Classes before: '${beforeClasses}'`);
  ipcRenderer.send('log', `[CSS] Classes after: '${afterClasses}'`);
}