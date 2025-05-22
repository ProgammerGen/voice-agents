// Development commit 0
const { ipcRenderer } = require('electron');

// Add function to sync settings with main process
function syncSettings() {
    const settings = {
        plannerType: localStorage.getItem('plannerType') || 'tavily',
        apiKey: localStorage.getItem('apiKey') || '',
        generateActionPlan: localStorage.getItem('generateActionPlan') === 'true',
        showActionPlan: localStorage.getItem('showActionPlan') === 'true',
        executeActionPlan: localStorage.getItem('executeActionPlan') === 'true',
        pasteBehavior: localStorage.getItem('pasteBehavior') || 'copy',
        textSpeed: localStorage.getItem('textSpeed') || 'regular',
        minimalMode: localStorage.getItem('minimalMode') === 'true'
    };
    ipcRenderer.send('settings-updated', settings);
}

document.addEventListener('DOMContentLoaded', () => {
    // Add close button handler
    const closeButton = document.getElementById('close-button');
    closeButton.addEventListener('click', () => {
        window.close();
    });
    
    const plannerTypeSelect = document.getElementById('planner-type');
    const apiKeyInput = document.getElementById('api-key');
    const apiKeyLabel = document.getElementById('api-key-label');
    const generateActionPlanToggle = document.getElementById('generate-action-plan-toggle');
    const showActionPlanToggle = document.getElementById('show-action-plan-toggle');
    const executeActionPlanToggle = document.getElementById('execute-action-plan-toggle');
    const minimalModeToggle = document.getElementById('minimal-mode-toggle');
    const pasteBehaviorSelect = document.getElementById('paste-behavior');
    const textSpeedSelect = document.getElementById('text-speed');
    const saveApiKeyButton = document.getElementById('save-api-key');

    // Load saved settings with proper defaults
    const savedPlannerType = localStorage.getItem('plannerType') || 'tavily';
    const savedApiKey = localStorage.getItem('apiKey') || '';
    const generateActionPlan = localStorage.getItem('generateActionPlan') === 'true';
    const showActionPlan = localStorage.getItem('showActionPlan') === 'true';
    const executeActionPlan = localStorage.getItem('executeActionPlan') === 'true';
    const minimalMode = localStorage.getItem('minimalMode') === 'true';
    const pasteBehavior = localStorage.getItem('pasteBehavior') || 'copy';
    const textSpeed = localStorage.getItem('textSpeed') || 'regular';

    // Set initial values
    plannerTypeSelect.value = savedPlannerType;
    pasteBehaviorSelect.value = pasteBehavior;
    textSpeedSelect.value = textSpeed;
    
    // Update API key visibility immediately
    const apiKeyContainer = apiKeyInput.closest('.setting-item');
    if (savedPlannerType === 'ollama') {
        apiKeyContainer.style.display = 'none';
        apiKeyInput.value = ''; // Clear any saved API key
        localStorage.removeItem('apiKey'); // Remove from storage
    } else {
        apiKeyContainer.style.display = 'block';
        if (savedApiKey) {
            apiKeyInput.value = savedApiKey;
            apiKeyInput.type = 'password';
            saveApiKeyButton.textContent = 'Saved';
            saveApiKeyButton.classList.add('saved');
        }
    }

    // Set initial toggle states
    generateActionPlanToggle.checked = generateActionPlan;
    showActionPlanToggle.checked = showActionPlan;
    executeActionPlanToggle.checked = executeActionPlan;
    minimalModeToggle.checked = minimalMode;

    function updateApiKeyLabel() {
        const apiKeyContainer = apiKeyInput.closest('.setting-item');
        switch(plannerTypeSelect.value) {
            case 'tavily':
                apiKeyLabel.textContent = 'Tavily API Key';
                apiKeyContainer.style.display = 'block';
                break;
            case 'perplexity':
                apiKeyLabel.textContent = 'Perplexity API Key';
                apiKeyContainer.style.display = 'block';
                break;
            case 'ollama':
                apiKeyLabel.textContent = 'Ollama Server URL';
                // Hide API key input for Ollama as it doesn't use an API key
                apiKeyContainer.style.display = 'none';
                break;
        }
    }

    function updateDependentToggles(generateActionPlanEnabled) {
        const showActionPlanToggle = document.getElementById('show-action-plan-toggle');
        
        // Only show action plan should be dependent on generate action plan
        showActionPlanToggle.parentElement.classList.toggle('disabled', !generateActionPlanEnabled);
        showActionPlanToggle.disabled = !generateActionPlanEnabled;
        
        // If generate action plan is disabled, also disable show action plan
        if (!generateActionPlanEnabled) {
            showActionPlanToggle.checked = false;
            localStorage.setItem('showActionPlan', false);
        }
        
        // Remove dependency for execute action plan
        const executeActionPlanToggle = document.getElementById('execute-action-plan-toggle');
        executeActionPlanToggle.parentElement.classList.remove('disabled');
        executeActionPlanToggle.disabled = false;
    }

    updateApiKeyLabel();
    updateDependentToggles(generateActionPlan);

    // Add handler for paste behavior changes
    pasteBehaviorSelect.addEventListener('change', (event) => {
        const value = event.target.value;
        localStorage.setItem('pasteBehavior', value);
        syncSettings();
    });

    // Update planner type change handler
    plannerTypeSelect.addEventListener('change', (event) => {
        const value = event.target.value;
        console.log('Changing planner type to:', value);
        
        // Handle API key visibility immediately for better UX
        const apiKeyContainer = apiKeyInput.closest('.setting-item');
        if (value === 'ollama') {
            apiKeyContainer.style.display = 'none';
            apiKeyInput.value = '';
            saveApiKeyButton.textContent = 'Save';
            saveApiKeyButton.classList.remove('saved');
        } else {
            apiKeyContainer.style.display = 'block';
            // Don't restore API key yet - wait for server confirmation
            apiKeyInput.value = '';
            saveApiKeyButton.textContent = 'Save';
            saveApiKeyButton.classList.remove('saved');
        }
        
        // Update backend
        ipcRenderer.send('ws-message', {
            type: 'update_planner',
            plannerType: value
        });
    });

    saveApiKeyButton.addEventListener('click', () => {
        if (saveApiKeyButton.classList.contains('saved')) return;
        
        // Don't save API key for Ollama
        if (plannerTypeSelect.value === 'ollama') return;
        
        const value = apiKeyInput.value;
        if (!value.trim()) {
            // Show error if empty
            const hint = document.getElementById('api-key-hint');
            hint.textContent = 'API key cannot be empty';
            hint.style.color = '#ff4444';
            setTimeout(() => {
                hint.textContent = 'Required for action plan generation';
                hint.style.color = '#888';
            }, 3000);
            return;
        }
        
        localStorage.setItem('apiKey', value);
        
        ipcRenderer.send('ws-message', {
            type: 'update_api_key',
            apiKey: value,
            service: plannerTypeSelect.value
        });
        
        saveApiKeyButton.textContent = 'Saved';
        saveApiKeyButton.classList.add('saved');
        apiKeyInput.type = 'password';
    });

    apiKeyInput.addEventListener('input', () => {
        saveApiKeyButton.textContent = 'Save';
        saveApiKeyButton.classList.remove('saved');
    });

    // Update other toggle handlers
    generateActionPlanToggle.addEventListener('change', (event) => {
        const generateActionPlan = event.target.checked;
        localStorage.setItem('generateActionPlan', generateActionPlan);
        updateDependentToggles(generateActionPlan);
        syncSettings();
        
        // Send updated preferences to server
        ipcRenderer.send('ws-message', {
            type: 'update_preferences',
            preferences: {
                generateActionPlan,
                showActionPlan: showActionPlanToggle.checked,
                executeActionPlan: executeActionPlanToggle.checked
            }
        });
    });

    showActionPlanToggle.addEventListener('change', (event) => {
        localStorage.setItem('showActionPlan', event.target.checked);
        syncSettings();
        ipcRenderer.send('ws-message', {
            type: 'update_preferences',
            preferences: {
                generateActionPlan: generateActionPlanToggle.checked,
                showActionPlan: event.target.checked,
                executeActionPlan: executeActionPlanToggle.checked
            }
        });
    });

    executeActionPlanToggle.addEventListener('change', (event) => {
        localStorage.setItem('executeActionPlan', event.target.checked);
        syncSettings();
        ipcRenderer.send('ws-message', {
            type: 'update_preferences',
            preferences: {
                generateActionPlan: generateActionPlanToggle.checked,
                showActionPlan: showActionPlanToggle.checked,
                executeActionPlan: event.target.checked
            }
        });
    });

    // Add handler for minimal mode toggle
    minimalModeToggle.addEventListener('change', (event) => {
        const value = event.target.checked;
        localStorage.setItem('minimalMode', value);
        
        // Send updated preferences to server and force window resize
        ipcRenderer.send('ws-message', {
            type: 'update_preferences',
            preferences: {
                generateActionPlan: generateActionPlanToggle.checked,
                showActionPlan: showActionPlanToggle.checked,
                executeActionPlan: executeActionPlanToggle.checked,
                minimalMode: value
            }
        });

        // Force window resize based on minimal mode
        ipcRenderer.send('toggle-minimal-mode', value);
        
        syncSettings();
    });

    // Add handler for text speed changes
    textSpeedSelect.addEventListener('change', (event) => {
        const value = event.target.value;
        localStorage.setItem('textSpeed', value);
        syncSettings();
    });

    // Sync settings on initial load
    syncSettings();
}); 