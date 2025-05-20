// Development commit 0
const { app, Tray, Menu, globalShortcut, BrowserWindow, screen, nativeTheme, ipcMain, clipboard } = require('electron');
const path = require('path');
const WebSocket = require('ws');
const { exec, spawn } = require('child_process');
const os = require('os');
const fs = require('fs');
const net = require('net');

// Define log function to fix ReferenceError
function log(message) {
  console.log(message);
}

let tray = null;
let mainWindow = null;
let settingsWindow = null;
let isRecording = false;
let ws = null;
let isQuitting = false;  // Flag to track if app is quitting
let loadingWindow = null;
let lastTabPressTime = 0;
const DOUBLE_TAB_DELAY = 500; // Time window in milliseconds for double tab
const MODEL_CACHE_FILE = path.join(app.getPath('userData'), 'model-cache.json');
let pythonProcess = null; // Store reference to Python process
const INIT_STATE_FILE = path.join(app.getPath('userData'), 'init_state.json');
const isDarwin = process.platform === 'darwin';
let windowsPaste = null;
const SETTINGS_FILE = path.join(app.getPath('userData'), 'settings.json');

// Add a variable to store the window info from the shortcut press
let lastWindowInfo = null;

// Add a global variable to store the previously active application
let lastActiveApp = null;

// Add near the top of the file with other utility functions
const execPromise = (cmd) => {
    return new Promise((resolve, reject) => {
        exec(cmd, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
            if (error) {
                console.error(`[ExecPromise] Error executing command: ${cmd}`, error);
                if (stderr) console.error(`[ExecPromise] Stderr:`, stderr);
                reject(error);
                return;
            }
            if (stderr) {
                console.log(`[ExecPromise] Non-fatal stderr:`, stderr);
            }
            resolve(stdout.trim());
        });
    });
};

// Only load the native module on Windows
if (process.platform === 'win32') {
    try {
        // Try multiple possible locations for the native module
        const possiblePaths = [
            path.join(__dirname, 'build', 'Release', 'native_paste.node'),
            path.join(process.resourcesPath, 'app.asar.unpacked', 'build', 'Release', 'native_paste.node'),
            path.join(app.getAppPath(), '..', 'build', 'Release', 'native_paste.node'),
            path.join(process.resourcesPath, 'build', 'Release', 'native_paste.node')
        ];
        
        let moduleLoaded = false;
        let loadErrors = [];
        
        for (const modulePath of possiblePaths) {
            try {
                if (fs.existsSync(modulePath)) {
                    console.log(`Found native module at: ${modulePath}`);
                    windowsPaste = require(modulePath);
                    moduleLoaded = true;
                    break;
                } else {
                    loadErrors.push(`Module not found at: ${modulePath}`);
                }
            } catch (pathError) {
                loadErrors.push(`Error loading from ${modulePath}: ${pathError.message}`);
            }
        }
        
        if (!moduleLoaded) {
            console.error('Failed to load windows_paste module from any location:');
            loadErrors.forEach(err => console.error(`- ${err}`));
            throw new Error('Native module not found in any expected location');
        } else {
            console.log('Successfully loaded windows_paste native module');
        }
    } catch (err) {
        console.error('Failed to load windows_paste module:', err);
        windowsPaste = null;
    }
}

// Add IPC handlers for logging
ipcMain.on('log', (event, message) => {
  console.log('Renderer:', message);
});

ipcMain.on('log-error', (event, message) => {
  console.error('Renderer Error:', message);
});

// Add IPC handler for window hide at the top level
ipcMain.on('hide-window', () => {
  console.log('Received hide-window event from renderer');
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      console.log('Minimizing window...');
      // Try hide first, then minimize as fallback
      mainWindow.hide();
      if (mainWindow.isVisible()) {
        mainWindow.minimize();
      }
      // Close settings window if it exists
      if (settingsWindow && !settingsWindow.isDestroyed()) {
        settingsWindow.close();
      }
      console.log('Window minimize called');
    } catch (error) {
      console.error('Error minimizing window:', error);
    }
  } else {
    console.log('Window not available for minimize');
  }
});

// Add IPC handler for stop recording
ipcMain.on('stop-recording', () => {
  if (isRecording) {
    console.log('Stopping recording from close button');
    toggleRecording();
  }
});

// Add IPC handler for force window expansion
ipcMain.on('force-expand-window', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  
  const settings = loadSettings();
  const isMinimalMode = settings.minimalMode;
  
  // Don't expand if in minimal mode
  if (isMinimalMode) return;
  
  // Force window to expanded size
  const windowWidth = 400;  // Standard width for expanded mode
  const windowHeight = 200; // Initial expanded height
  
  mainWindow.setSize(windowWidth, windowHeight);
  mainWindow.setResizable(true);
  
  // Ensure window is visible and on top
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.focus();
});

// Update window resize handler
ipcMain.on('content-height-changed', (event, contentHeight) => {
  if (!mainWindow || !mainWindow.isVisible()) {
    log(`[WindowResize] Ignoring resize request - window not visible or not created`);
    return;
  }

  const [currentX, currentY] = mainWindow.getPosition();
  const [currentWidth, currentHeight] = mainWindow.getSize();
  const primaryDisplay = screen.getPrimaryDisplay();
  const { height: screenHeight } = primaryDisplay.workAreaSize;
  
  log(`[WindowResize] Request to resize window to height: ${contentHeight}px (current: ${currentHeight}px)`);
  
  // Get settings to check if we're in minimal mode
  const settings = loadSettings();
  const isMinimalMode = settings.minimalMode;
  
  // Check if we're in minimal mode (toolbar only)
  if (isMinimalMode || contentHeight === 30) {
    log(`[WindowResize] Setting minimal mode height (30px)`);
    // Set a fixed minimal height for toolbar-only mode
    mainWindow.setSize(200, 30);
    mainWindow.setPosition(currentX, currentY);
    log(`[WindowResize] Window resized to: 200x30 at position (${currentX}, ${currentY})`);
    return;
  }
  
  // Use the appropriate width based on minimal mode
  const windowWidth = 400; // Always use full width when not in minimal mode
  
  // Calculate new height with padding and max height limit
  const newHeight = Math.min(contentHeight + 40, Math.floor(screenHeight * 0.7));
  log(`[WindowResize] Calculated new height: ${newHeight}px (raw content height: ${contentHeight}px)`);
  
  // Always apply the resize to ensure proper display
  const newY = Math.min(currentY, screenHeight - newHeight - 20);
  log(`[WindowResize] Resizing window to: ${windowWidth}x${newHeight} at position (${currentX}, ${newY})`);
  mainWindow.setSize(windowWidth, newHeight);
  mainWindow.setPosition(currentX, newY);
});

function createWindow() {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width: screenWidth, height: screenHeight } = primaryDisplay.workAreaSize;
  
  // Check if we're in minimal mode
  const settings = loadSettings();
  const isMinimalMode = settings.minimalMode;
  
  // Set initial window width based on minimal mode
  const windowWidth = isMinimalMode ? 200 : 400;
  
  // Set initial window height and properties based on mode
  mainWindow = new BrowserWindow({
    width: windowWidth,
    height: isMinimalMode ? 30 : 200,
    minHeight: isMinimalMode ? 30 : 200,
    maxHeight: isMinimalMode ? 30 : Math.floor(screenHeight * 0.7),
    show: false,
    frame: false,
    alwaysOnTop: false,
    skipTaskbar: true,
    backgroundColor: '#1e1e1e',
    hasShadow: true,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    },
    resizable: !isMinimalMode,
    // macOS specific settings
    vibrancy: isDarwin ? 'dark' : null,
    visualEffectState: isDarwin ? 'active' : null,
    titleBarStyle: isDarwin ? 'customButtonsOnHover' : 'default',
    trafficLightPosition: { x: -20, y: -20 }  // Move traffic lights off-screen
  });

  mainWindow.loadFile('index.html');
  
  // Position window in bottom right initially
  const initialX = screenWidth - (isMinimalMode ? 220 : 420);
  const initialY = screenHeight - (isMinimalMode ? 70 : 240);
  mainWindow.setPosition(initialX, initialY);
  
  // Set up window state management
  mainWindow.on('show', () => {
    console.log('[Window] Main window shown');
    console.log('[Window] Is Visible:', mainWindow.isVisible());
    console.log('[Window] Is Focused:', mainWindow.isFocused());
    console.log('[Window] Is Always On Top:', mainWindow.isAlwaysOnTop());
    
    // Check if we're in minimal mode
    const settings = loadSettings();
    const isMinimalMode = settings.minimalMode;
    
    if (isMinimalMode) {
      console.log('[MinimalMode] Enforcing minimal window size on show');
      mainWindow.setSize(200, 30);
    } else {
      console.log('[Normal Mode] Enforcing normal window size on show');
      mainWindow.setSize(400, mainWindow.getSize()[1]);
    }
    
    // Platform-specific show behavior
    if (isDarwin) {
      // On macOS, we need to explicitly focus and set alwaysOnTop
      mainWindow.focus();
      // Use a shorter delay on macOS
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setAlwaysOnTop(true, 'screen-saver');
        }
      }, 50);
    } else {
      // Original behavior for Windows
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setAlwaysOnTop(true, 'screen-saver');
          mainWindow.focus();
        }
      }, 100);
    }
  });
  
  mainWindow.on('hide', () => {
    // Ensure window is properly hidden
    mainWindow.setAlwaysOnTop(false);
  });

  mainWindow.on('focus', () => {
    console.log('[Window] Main window focused');
    if (isDarwin && !mainWindow.isAlwaysOnTop()) {
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
    }
  });

  mainWindow.on('blur', () => {
    console.log('[Window] Main window lost focus');
    // On macOS, we want to keep alwaysOnTop even when blurred
    if (!isDarwin) {
      mainWindow.setAlwaysOnTop(false);
    }
  });

  setupWebSocket();
}

function createTray() {
  // Clean up existing tray if it exists
  if (tray) {
    tray.destroy();
  }
  
  tray = new Tray(path.join(__dirname, 'assets', 'tray-icon.png'));
  
  const contextMenu = Menu.buildFromTemplate([
    { 
      label: 'Start/Stop Recording (Ctrl+Space)',
      click: toggleRecording 
    },
    { type: 'separator' },
    { 
      label: 'Show Status',
      click: () => {
        mainWindow.show();
        mainWindow.focus();
      }
    },
    { type: 'separator' },
    { 
      label: 'Quit', 
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);

  tray.setToolTip('EVA');
  tray.setContextMenu(contextMenu);
  
  // Single-click on tray icon shows window
  tray.on('click', () => {
    mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send('window-shown');  // Send event when showing window
  });
}

// Add this function before startPythonBackend
async function findAvailablePort(startPort = 8000, maxAttempts = 10) {
  for (let port = startPort; port < startPort + maxAttempts; port++) {
    try {
      await new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on('error', reject);
        server.listen(port, '127.0.0.1', () => {
          const address = server.address();
          server.close(() => resolve(address.port));
        });
      });
      console.log(`Found available port: ${port}`);
      return port;
    } catch (err) {
      console.log(`Port ${port} is in use, trying next port`);
      continue;
    }
  }
  throw new Error(`No available ports found between ${startPort} and ${startPort + maxAttempts - 1}`);
}

// Update startPythonBackend to use the port
function startPythonBackend() {
  try {
    const initState = getInitState();
    const pythonPath = getPythonPath();

    // Get the correct executable name based on platform
    const exeName = process.platform === 'darwin' ? 'eva' : 'eva.exe';

    // In packaged app, binary is directly in resources folder
    const exePath = app.isPackaged ?
      path.join(pythonPath, exeName) :
      path.join(pythonPath, 'server.py');

    console.log('Python path:', pythonPath);
    console.log('Executable path:', exePath);

    // Define the function to start the actual Python process first
    // so it's available in the scope of the cleanup logic below
    async function startPythonProcess() {
      // Find an available port first
      let port;
      try {
        port = await findAvailablePort();
        console.log(`Selected port ${port} for Python backend`);
        // Store port globally for WebSocket setup
        global.pythonPort = port;
      } catch (err) {
        console.error('Failed to find available port:', err);
        loadingWindow?.webContents.send('python-error', 'Failed to find available port');
        return;
      }

      const args = [`--port=${port}`];  // Add port argument
      if (initState.firstRun) {
        args.push('--force-init');
        loadingWindow?.webContents.send('update-status', {
          message: 'First run - Initializing models...',
          progress: 10
        });
      } else {
        args.push('--skip-init');
        loadingWindow?.webContents.send('update-status', {
          message: 'Loading from cache...',
          progress: 50
        });
      }

      const spawnOptions = {
        detached: false, // Keep attached on macOS/Linux for easier cleanup via parent
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'] // stdin, stdout, stderr
      };

      // Set environment variables for Intel Macs to prevent OpenMP conflicts
      if (process.platform === 'darwin') {
        // Detect if running on Intel Mac by checking CPU architecture
        const isIntelMac = process.arch === 'x64';
        if (isIntelMac) {
          console.log('[MacOS Intel] Detected Intel Mac, setting OpenMP environment variables to prevent conflicts');
          spawnOptions.env = {
            ...process.env,  // Copy existing environment
            KMP_DUPLICATE_LIB_OK: 'TRUE',
            OMP_NUM_THREADS: '1'  // Limit OpenMP threads to prevent thread explosion
          };
        }
      }

      // Detached must be true on Windows to allow unref()
      if (process.platform === 'win32') {
        spawnOptions.detached = true;
      }

      let processToSpawn;
      let processArgs;
      let cwd;

      // Determine how to spawn based on packaged vs dev
      if (app.isPackaged) {
        // Make the binary executable on macOS/Linux
        if (process.platform !== 'win32') {
          try {
            fs.chmodSync(exePath, 0o755);
            console.log('Made binary executable:', exePath);
          } catch (err) {
            console.error('Failed to make binary executable:', err);
            // Handle error appropriately, maybe notify user and exit?
            const errorMsg = `Failed to set permissions on backend executable: ${err.message}`;
            loadingWindow?.webContents.send('python-error', errorMsg);
            mainWindow?.webContents.send('backend-error', errorMsg);
            return; // Don't attempt to spawn if permissions failed
          }
        }
        processToSpawn = exePath;
        processArgs = args;
        cwd = pythonPath; // Use resources directory as CWD for packaged app
        spawnOptions.cwd = cwd;
        console.log('Starting packaged binary:', processToSpawn);
      } else {
        // In development, use Python interpreter
        processToSpawn = 'python';
        processArgs = [exePath, ...args];
        cwd = pythonPath; // Use python-backend as CWD for dev
        spawnOptions.cwd = cwd;
        console.log('Starting development server:', processToSpawn, processArgs.join(' '));
      }

      console.log('Working directory:', cwd);
      console.log('Arguments:', processArgs);
      console.log("Spawning process with options:", spawnOptions);

      try {
        pythonProcess = spawn(processToSpawn, processArgs, spawnOptions);
      } catch (spawnErr) {
         console.error(`Error spawning backend process: ${spawnErr.message}`);
         const errorMsg = `Failed to launch backend process: ${spawnErr.message}`;
         loadingWindow?.webContents.send('python-error', errorMsg);
         mainWindow?.webContents.send('backend-error', errorMsg);
         pythonProcess = null;
         return;
      }

       // Detach the process on Windows AFTER spawning so we can unref()
       if (process.platform === 'win32' && pythonProcess) {
         pythonProcess.unref();
       }

      // Handle stdout
       pythonProcess.stdout.on('data', (data) => {
         const output = data.toString();
         console.log('Python backend:', output.trim()); // Trim whitespace

         if (output.includes('Uvicorn running on')) { // More reliable check for server ready
           if (initState.firstRun) {
             saveInitState({ firstRun: false, lastInit: new Date().toISOString() });
           }
           // Delay completion slightly to ensure websocket can connect
           setTimeout(() => {
               loadingWindow?.webContents.send('setup-complete');
           }, 500);
         }

         loadingWindow?.webContents.send('python-output', output);
       });

      // Handle stderr
      pythonProcess.stderr.on('data', (data) => {
        const message = data.toString();
        // Filter common non-errors but log everything else as error
        if (message.includes('INFO:') || message.includes('DEBUG:') || message.includes('WARNING:')) {
           console.log('Python backend (stderr-info):', message.trim());
           loadingWindow?.webContents.send('python-output', message); // Show warnings in loading too
         } else {
           console.error('Python backend error:', message.trim());
           // Potentially notify loading window of critical error?
           // loadingWindow?.webContents.send('python-error', message);
         }
      });

      pythonProcess.on('close', (code) => {
        console.log(`Python backend process exited with code ${code}`);
        // If the process exits unexpectedly (non-zero code) and we are not quitting, notify user.
        if (code !== 0 && !isQuitting) {
            console.error(`Python backend process closed unexpectedly with code ${code}.`);
            const errorMsg = `Backend process stopped unexpectedly (code: ${code}). Please restart the application.`;
            // Send error to main window if it exists, otherwise maybe show dialog?
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('backend-error', errorMsg);
            } else {
                 // Consider using Electron dialog module here if needed
            }
        }
        pythonProcess = null; // Clear reference
      });

      pythonProcess.on('error', (err) => {
          // This is for errors *after* spawning the process (e.g., process terminated unexpectedly)
          console.error('Error from Python backend process:', err);
          const errorMsg = `Backend process error: ${err.message}`;
          loadingWindow?.webContents.send('python-error', errorMsg);
          mainWindow?.webContents.send('backend-error', errorMsg);
          pythonProcess = null; // Clear reference
      });
    } // End of startPythonProcess function definition


    // --- Platform-specific Cleanup Logic ---

    // Windows: Use taskkill based on port (existing logic refined)
    if (process.platform === 'win32') {
      console.log('[Windows Cleanup] Checking for existing processes on port 8000...');
      try {
        // Use netstat piped to findstr to find the PID
        const findProcess = spawn('cmd.exe', ['/c', 'netstat -ano | findstr :8000'], {
          windowsHide: true
        });
        let foundPID = null;
        let netstatOutput = '';

        findProcess.stdout.on('data', (data) => {
          netstatOutput += data.toString();
          const lines = netstatOutput.split('\n'); // Use single backslash for newline split
          for (const line of lines) {
            // Example line: TCP    127.0.0.1:8000         0.0.0.0:0              LISTENING       12345
            const parts = line.trim().split(/\s+/); // Use single backslash for whitespace split
            if (parts.length >= 4 && parts[1].includes(':8000') && parts[3] === 'LISTENING') {
              foundPID = parts[parts.length - 1];
              console.log(`[Windows Cleanup] Found listening process PID ${foundPID} on port 8000. Attempting to kill...`);
              // Kill the process and its children using taskkill
              spawn('taskkill', ['/F', '/PID', foundPID, '/T'], {
                windowsHide: true,
                stdio: 'ignore' // Ignore stdout/stderr of taskkill
              }).on('close', (killCode) => {
                  console.log(`[Windows Cleanup] Taskkill for PID ${foundPID} exited with code ${killCode}.`);
                  // Proceed to start process slightly after taskkill finishes
                  setTimeout(startPythonProcess, 500);
              }).on('error', (killErr) => {
                  console.error(`[Windows Cleanup] Failed to run taskkill for PID ${foundPID}: ${killErr.message}`);
                  // Still try to start the process even if taskkill errored
                  setTimeout(startPythonProcess, 500);
              });
              // Stop searching once found
              findProcess.stdout.removeAllListeners('data'); // Stop processing further output
              findProcess.stderr.removeAllListeners('data');
              if (!findProcess.killed) findProcess.kill(); // Kill netstat itself
              return; 
            }
          }
        });

        findProcess.stderr.on('data', (data) => {
            // findstr returns error code 1 if not found, which can go to stderr
            if (!data.toString().includes('FINDSTR: Cannot open')) { // Ignore expected "not found" messages
                 console.warn(`[Windows Cleanup] netstat/findstr stderr: ${data.toString().trim()}`);
            }
        });

        // If netstat finishes without finding the PID, start the process
        findProcess.on('close', (code) => {
          if (!foundPID) { // Only proceed if PID wasn't found and killed above
            console.log(`[Windows Cleanup] netstat/findstr finished (code ${code}). No listening process found on port 8000.`);
            // Start immediately if no process was found/killed
            startPythonProcess(); 
          }
        });

        findProcess.on('error', (err) => {
           console.error('[Windows Cleanup] Error executing netstat/findstr command:', err);
           console.log('[Windows Cleanup] Attempting to start Python process despite check error.');
           startPythonProcess(); // Start anyway if check fails
        });
      } catch (error) {
        console.error('[Windows Cleanup] Error setting up netstat check:', error);
        startPythonProcess(); // Start anyway if check fails
      }
    }
    // macOS & Linux: Use pkill by process name
    else if (process.platform === 'darwin' || process.platform === 'linux') { 
      const platformName = process.platform === 'darwin' ? 'macOS' : 'Linux';
      console.log(`[${platformName} Cleanup] Attempting to kill existing '${exeName}' processes...`);
      const killCmd = 'pkill';
      // -f matches against full command line. Add executable name for specificity.
      // Using just exeName might be too broad if other processes have 'eva' in their args.
      // Let's make it more specific by potentially matching the path if packaged.
      const patternToKill = app.isPackaged ? exePath : exeName; // Match full path if packaged
      const killArgs = ['-f', patternToKill]; 
      console.log(`[${platformName} Cleanup] Running: ${killCmd} ${killArgs.join(' ')}`);

      const killProcess = spawn(killCmd, killArgs, { windowsHide: true });

      let pkillOutput = '';
      killProcess.stdout.on('data', (data) => {
          pkillOutput += data.toString();
      });
      killProcess.stderr.on('data', (data) => {
          pkillOutput += data.toString(); // Combine stdout/stderr for logging
      });

      killProcess.on('close', (code) => {
        if (pkillOutput) console.log(`[${platformName} Cleanup] pkill output: ${pkillOutput.trim()}`);
        if (code === 0) {
          console.log(`[${platformName} Cleanup] Successfully terminated existing '${patternToKill}' process(es).`);
        } else if (code === 1) {
          // pkill returns 1 if no processes were matched
          console.log(`[${platformName} Cleanup] No existing '${patternToKill}' processes found to kill.`);
        } else {
          // Other non-zero codes indicate an error
          console.warn(`[${platformName} Cleanup] ${killCmd} command exited with code ${code}.`);
        }
        // Add a short delay before starting the new process to allow system cleanup
        console.log(`[${platformName} Cleanup] Waiting 500ms before starting new process...`);
        setTimeout(startPythonProcess, 500);
      });

      killProcess.on('error', (err) => {
        // This is for errors *after* spawning the process (e.g., process terminated unexpectedly)
        console.error(`[${platformName} Cleanup] Error executing ${killCmd}:`, err);
        console.log(`[${platformName} Cleanup] Attempting to start Python process despite pkill error.`);
        // Try starting the process anyway, maybe it wasn't running
        startPythonProcess();
      });
    } 
    // Fallback for other platforms: Start directly
    else {
       console.log(`[Cleanup] Skipping specific process cleanup for unsupported platform: ${process.platform}. Starting process directly.`);
       startPythonProcess();
    }

  } catch (error) {
    console.error('Critical error setting up backend startup:', error);
    const errorMsg = `Failed to initialize backend startup: ${error.message}`;
    loadingWindow?.webContents.send('python-error', errorMsg);
    mainWindow?.webContents.send('backend-error', errorMsg);
  }
} // End of startPythonBackend function

// Update setupWebSocket to use the discovered port
function setupWebSocket() {
  const port = global.pythonPort || 8000;  // Fallback to 8000 if not set
  ws = new WebSocket(`ws://localhost:${port}/ws`);

  ws.on('open', () => {
    console.log('WebSocket connected');
    // Send initial ping
    ws.send(JSON.stringify({ type: 'ping' }));
  });

  ws.on('message', (data) => {
    try {
      const message = JSON.parse(data.toString());
      console.log('Received WebSocket message:', message);
      
      // Forward all WebSocket messages to the renderer
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('ws-message', data.toString());
      }
      
      // Handle specific messages for main process
      switch (message.status) {
        case 'recording_started':
          mainWindow.webContents.send('toggle-orb', true);
          break;
          
        case 'transcription_complete':
          mainWindow.webContents.send('transcription-complete', {
            transcript: message.transcript,
            language: message.language,
            confidence: message.language_probability
          });
          break;
          
        case 'processing':
          mainWindow.webContents.send('update-status', message.message);
          break;
          
        case 'streaming_update':
          mainWindow.webContents.send('streaming-update', message.text);
          break;
          
        case 'action_plan_complete':
          mainWindow.webContents.send('action-plan-ready', message.action_plan);
          mainWindow.webContents.send('processing-complete');
          break;
          
        case 'error':
          mainWindow.webContents.send('error', message.message);
          break;
      }
    } catch (error) {
      console.error('Error parsing WebSocket message:', error);
    }
  });

  ws.on('close', () => {
    console.log('WebSocket disconnected');
    if (!isQuitting) {
      setTimeout(setupWebSocket, 1000); // Reconnect after 1 second
    }
  });

  ws.on('error', (error) => {
    console.error('WebSocket error:', error);
  });
}

function toggleRecording() {
  console.log('toggleRecording called');
  console.log('WebSocket state:', ws ? ws.readyState : 'no websocket');

  if (!ws || ws.readyState !== WebSocket.OPEN) {
    console.log('WebSocket not connected');
    return;
  }

  isRecording = !isRecording;
  console.log('Recording state:', isRecording);
  
  // Check if we're in minimal mode
  const settings = loadSettings();
  const isMinimalMode = settings.minimalMode;
  
  // Regular window management
  if (isRecording) {
    if (!mainWindow.isVisible()) {
      mainWindow.show();
      if (isDarwin) {
        mainWindow.focus();
        mainWindow.setAlwaysOnTop(true, 'screen-saver');
      }
    }
    if (isMinimalMode) {
      console.log('[MinimalMode] Setting minimal window size');
      mainWindow.setSize(200, 30);
    }
    mainWindow.webContents.send('window-shown');
  } else {
    if (isDarwin) {
      mainWindow.setAlwaysOnTop(false);
    }
    if (!mainWindow.isVisible()) {
      mainWindow.hide();
    }
  }
  
  // Update UI immediately
  mainWindow.webContents.send('toggle-orb', isRecording);
  
  // Send recording command with raw window info
  ws.send(JSON.stringify({
    command: isRecording ? 'start' : 'stop',
    timestamp: new Date().toISOString(),
    windowInfo: lastWindowInfo || null
  }));
}

// Add this to the existing WebSocket setup
ipcMain.on('ws-message', (event, message) => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
});

// Add handler for action plan preference
ipcMain.on('update-action-plan-preference', (event, enabled) => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({
      type: 'update_preference',
      generateActionPlan: enabled
    }));
  }
});

// When showing the window, save the active application first
ipcMain.on('show-window', async (event, data) => {
  console.log('[Main] Received show-window event', data || {});
  
  // Skip saving the active app here - we already captured it in the shortcut handler
  // This prevents our saved value from being overwritten with "Electron"
  
  if (mainWindow && !mainWindow.isDestroyed()) {
    // Make sure we have position data or use defaults
    const positionData = data || {};
    await setWindowPosition(positionData);
    
    mainWindow.setAlwaysOnTop(true, 'floating');
    mainWindow.show();
    mainWindow.focus();
    event.reply('window-shown');
  } else {
    console.error('[Main] Cannot show window - main window is destroyed or null');
    event.reply('window-shown', { error: 'Main window unavailable' });
  }
});

// Add near other IPC handlers at the top
ipcMain.on('close-settings', () => {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.close();
  }
});

function createSettingsWindow() {
  console.log('[Settings] Creating settings window');
  
  if (settingsWindow) {
    console.log('[Settings] Settings window exists, focusing');
    settingsWindow.focus();
    return;
  }
  
  // Create settings window with larger dimensions
  const settingsWidth = 500;
  const settingsHeight = 600;
  
  settingsWindow = new BrowserWindow({
    width: settingsWidth,
    height: settingsHeight,
    resizable: true,
    minimizable: false,
    maximizable: false,
    frame: false,
    backgroundColor: '#252525',
    skipTaskbar: false,
    alwaysOnTop: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    },
    minWidth: 400,  // Set minimum width
    minHeight: 480  // Set minimum height
  });

  console.log('[Settings] Loading settings.html');
  settingsWindow.loadFile('settings.html');
  settingsWindow.center();

  // Debug events
  settingsWindow.webContents.on('did-finish-load', () => {
    console.log('[Settings] Settings window loaded');
  });

  settingsWindow.on('closed', () => {
    console.log('[Settings] Settings window closed');
    settingsWindow = null;
  });

  // Only open DevTools in development mode
  if (process.env.NODE_ENV === 'development') {
    settingsWindow.webContents.openDevTools({ mode: 'detach' });
  }
}

// Add IPC handler for opening settings
ipcMain.on('open-settings', () => {
  console.log('[Settings] Received open-settings event');
  createSettingsWindow();
});

function createLoadingWindow() {
  loadingWindow = new BrowserWindow({
    width: 600,
    height: 400,
    frame: false,
    resizable: false,
    transparent: true,
    icon: path.join(__dirname, 'assets', 'tray-icon.png'),
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  loadingWindow.loadFile('loading.html');
  loadingWindow.center();
}

// Add initialization state management
function getInitState() {
  try {
    if (fs.existsSync(INIT_STATE_FILE)) {
      return JSON.parse(fs.readFileSync(INIT_STATE_FILE, 'utf8'));
    }
  } catch (error) {
    console.error('Error reading init state:', error);
  }
  return { firstRun: true };
}

function saveInitState(state) {
  try {
    fs.writeFileSync(INIT_STATE_FILE, JSON.stringify(state));
  } catch (error) {
    console.error('Error saving init state:', error);
  }
}

// Add cleanup function
function cleanupAndExit() {
  console.log('Cleaning up before exit...');
  
  // Kill Python process if it exists
  if (pythonProcess) {
    try {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', pythonProcess.pid, '/f', '/t'], {
          detached: true,
          stdio: 'ignore'
        });
      } else {
        // For macOS and Linux
        process.kill(-pythonProcess.pid, 'SIGTERM');
      }
    } catch (error) {
      console.error('Error killing Python process:', error);
    }
  }

  // Close WebSocket connection if it exists
  if (ws) {
    try {
      ws.close();
    } catch (error) {
      console.error('Error closing WebSocket:', error);
    }
  }

  // Remove all shortcuts
  globalShortcut.unregisterAll();
}

// Update app quit handling
app.on('before-quit', () => {
  isQuitting = true;
  cleanupAndExit();
});

// Handle window-all-closed event
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    cleanupAndExit();
    app.quit();
  }
});

// Add process error handlers
process.on('SIGINT', () => {
  cleanupAndExit();
  app.quit();
});

process.on('SIGTERM', () => {
  cleanupAndExit();
  app.quit();
});

// Set up logging
function setupLogging() {
  const logDir = path.join(app.getPath('appData'), 'EVA', 'logs');
  if (!fs.existsSync(logDir)) {
    fs.mkdirSync(logDir, { recursive: true });
  }

  const logFile = path.join(logDir, 'eva.log');
  const logStream = fs.createWriteStream(logFile, { 
    flags: 'a',
    encoding: 'utf8'
  });

  // Helper function to format log messages with proper encoding
  function formatLogMessage(level, args) {
    const timestamp = new Date().toISOString();
    const message = args.map(arg => {
      if (typeof arg === 'string') {
        // Ensure string is properly encoded
        return Buffer.from(arg).toString('utf8');
      }
      if (arg instanceof Error) {
        return Buffer.from(arg.stack || arg.message).toString('utf8');
      }
      try {
        return Buffer.from(JSON.stringify(arg, null, 2)).toString('utf8');
      } catch (err) {
        return Buffer.from(String(arg)).toString('utf8');
      }
    }).join(' ');
    return `[${timestamp}] ${level}: ${message}\n`;
  }

  // Safe write to log file with encoding handling
  function safeLogWrite(message) {
    try {
      // Ensure message is properly encoded before writing
      const encodedMessage = Buffer.from(message).toString('utf8');
      logStream.write(encodedMessage);
    } catch (err) {
      // If writing to file fails, fallback to original console with encoding handling
      process.stderr.write(Buffer.from(`Failed to write to log file: ${err.message}\n`).toString('utf8'));
      process.stderr.write(Buffer.from(message).toString('utf8'));
    }
  }

  // Redirect console output to file with encoding handling
  const originalConsoleLog = console.log;
  const originalConsoleError = console.error;

  console.log = (...args) => {
    const message = formatLogMessage('INFO', args);
    safeLogWrite(message);
    originalConsoleLog.apply(console, args);
  };

  console.error = (...args) => {
    const message = formatLogMessage('ERROR', args);
    safeLogWrite(message);
    originalConsoleError.apply(console, args);
  };

  // Handle uncaught errors with encoding
  process.on('uncaughtException', (err) => {
    const message = formatLogMessage('UNCAUGHT', [err]);
    safeLogWrite(message);
    originalConsoleError.call(console, err);
  });

  // Clean up on exit
  process.on('exit', () => {
    if (logStream) {
      try {
        logStream.end();
      } catch (err) {
        process.stderr.write(Buffer.from(`Failed to close log stream: ${err.message}\n`).toString('utf8'));
      }
    }
  });

  console.log('EVA Started - Log file created at:', logFile);
}

// Call setupLogging before app.whenReady()
setupLogging();

// Update app.whenReady()
app.whenReady().then(() => {
  createLoadingWindow();
  startPythonBackend();
  
  // Handle continue button click
  ipcMain.on('continue-startup', () => {
    createWindow();
    createTray();
    
    // Register shortcuts
    globalShortcut.unregisterAll();
    
    // Register shortcut handler with platform-specific key combination
    const shortcutKey = isDarwin ? 'Option+Space' : 'CommandOrControl+Space';
    const registered = globalShortcut.register(shortcutKey, async () => {
      console.log(`${shortcutKey} pressed`);
      
      // Only capture active app when STARTING recording (not already recording)
      if (!isRecording) {
        console.log('[Shortcut] Starting recording - capturing active window');
      
        // Store window info if on Windows
        if (process.platform === 'win32' && windowsPaste) {
          try {
            console.log('[AutoPaste] Storing window state at shortcut press');
            lastWindowInfo = windowsPaste.storeWindowState();
            if (lastWindowInfo && lastWindowInfo.success) {
              console.log('[AutoPaste] Target Window Information:', {
                title: lastWindowInfo.windowTitle,
                class: lastWindowInfo.windowClass,
                processId: lastWindowInfo.processId,
                threadId: lastWindowInfo.threadId,
                handle: lastWindowInfo.windowHandle
              });
              
              // Check if it's a terminal window
              if (lastWindowInfo.windowClass === 'mintty' || lastWindowInfo.windowClass === 'ConsoleWindowClass') {
                console.log('[AutoPaste] Terminal window in focus:', {
                  type: lastWindowInfo.windowClass === 'mintty' ? 'Git Bash' : 'Windows Terminal',
                  title: lastWindowInfo.windowTitle
                });
              }
            }
          } catch (err) {
            console.error('[AutoPaste] Failed to store window state at shortcut:', err);
          }
        }
        
        // For macOS, save active application BEFORE showing window
        if (process.platform === 'darwin') {
          try {
            const script = `
            tell application "System Events"
                set frontApp to first application process whose frontmost is true
                set appName to name of frontApp
                try
                    set bundleId to bundle identifier of frontApp
                on error
                    set bundleId to ""
                end try
                try
                    set appPath to POSIX path of (application file of frontApp as alias)
                on error
                    set appPath to ""
                end try
                return appName & "|" & bundleId & "|" & appPath
            end tell`;
            
            // Execute the script and store result
            const tempScriptPath = path.join(app.getPath('temp'), 'get_frontmost_app.scpt');
            fs.writeFileSync(tempScriptPath, script);
            
            try {
              lastActiveApp = await execPromise(`osascript "${tempScriptPath}"`).then(output => {
                const [appName, bundleId, appPath] = output.split('|').map(s => s.trim());
                console.log('[Shortcut] Saved app info:', { appName, bundleId, appPath });
                return [appName, bundleId, appPath];
              });
            } catch (err) {
              console.error('[Shortcut] Failed to get active application:', err);
              lastActiveApp = null;
            }
            
            // Clean up temp file
            try {
              fs.unlinkSync(tempScriptPath);
            } catch (err) {
              console.error('[Shortcut] Error removing temp script:', err);
            }
          } catch (err) {
            console.error('[Shortcut] Error in active application detection:', err);
            lastActiveApp = null;
          }
        }
      } else {
        console.log('[Shortcut] Stopping recording - preserving original target window');
      }
      
      // Show window before toggling recording on macOS
      if (isDarwin && mainWindow && !mainWindow.isVisible()) {
        mainWindow.show();
        mainWindow.focus();
        // Small delay to ensure window is visible before recording starts
        setTimeout(() => toggleRecording(), 50);
      } else {
        toggleRecording();
      }
    });
    
    if (!registered) {
      console.error(`Failed to register ${shortcutKey} shortcut`);
    } else {
      console.log(`Registered ${shortcutKey} shortcut successfully`);
    }
    
    // Close loading window and minimize main window
    if (loadingWindow) {
      loadingWindow.close();
      loadingWindow = null;
    }
    if (mainWindow) {
      mainWindow.hide();
    }
  });

  // For macOS, create a proper application menu
  if (isDarwin) {
    const template = [
      {
        label: app.name,
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' }
        ]
      }
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }
});

function getPythonPath() {
  if (process.env.NODE_ENV === 'development') {
    // In development, use relative path from current directory
    return path.join(__dirname, '..', 'python-backend');
  }
  
  // In production, binary should be in the Resources directory directly, not in a subdirectory
  if (app.isPackaged) {
    return process.resourcesPath;
  } else {
    // When running with electron directly (not packaged)
    return path.join(__dirname, '..', 'python-backend');
  }
}

// Update the app activation handler for macOS
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  } else {
    mainWindow?.show();
    mainWindow?.webContents.send('window-shown');  // Send event when showing window
  }
});

// Update settings management functions
function loadSettings() {
    try {
        if (fs.existsSync(SETTINGS_FILE)) {
            const settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
            console.log('[Settings] Loaded settings:', settings);
            return settings;
        }
    } catch (err) {
        console.error('[Settings] Error reading settings:', err);
    }
    // Default settings
    const defaultSettings = {
        plannerType: 'tavily',
        apiKey: '',
        generateActionPlan: false,
        showActionPlan: false,
        executeActionPlan: false,
        autoCopy: true,
        autoPaste: true,
        pasteBehavior: 'paste-enter',
        minimalMode: false
    };
    console.log('[Settings] Using default settings:', defaultSettings);
    return defaultSettings;
}

function saveSettings(settings) {
    try {
        // Ensure settings directory exists
        const settingsDir = path.dirname(SETTINGS_FILE);
        if (!fs.existsSync(settingsDir)) {
            fs.mkdirSync(settingsDir, { recursive: true });
        }
        
        // Save settings
        fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
        console.log('[Settings] Saved settings:', settings);
        
        // Notify renderer of settings update
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('settings-updated', settings);
        }
        if (settingsWindow && !settingsWindow.isDestroyed()) {
            settingsWindow.webContents.send('settings-updated', settings);
        }
    } catch (err) {
        console.error('[Settings] Error saving settings:', err);
    }
}

// Add IPC handler for settings updates
ipcMain.on('settings-updated', (event, settings) => {
    console.log('[Settings] Received settings update:', settings);
    saveSettings(settings);
});

// Add autopaste utility functions
function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function attemptAutoPaste(transcript, preStoredState = false, maxRetries = 2) {
  let lastError = null;
  
  console.log('[AutoPaste] Starting autopaste sequence');
  console.log('[AutoPaste] Main window visible:', mainWindow?.isVisible());
  console.log('[AutoPaste] Main window focused:', mainWindow?.isFocused());
  console.log('[AutoPaste] Has pre-stored state:', preStoredState);
  
  // Check if the native module is available
  if (!windowsPaste) {
    console.error('[AutoPaste] Windows paste module not available - module failed to load');
    return false;
  }
  
  // Verify the required functions exist
  if (typeof windowsPaste.simulatePaste !== 'function' || 
      typeof windowsPaste.storeWindowState !== 'function') {
    console.error('[AutoPaste] Windows paste module is missing required functions');
    return false;
  }
  
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      console.log(`[AutoPaste] Attempt ${attempt + 1} starting`);
      
      // Only try to store state if we don't have it pre-stored
      if (!preStoredState) {
        console.log('[AutoPaste] Storing window state');
        const windowInfo = windowsPaste.storeWindowState();
        if (!windowInfo || !windowInfo.success) {
          throw new Error('Failed to store window state - no active window or EVA window focused');
        }
        console.log('[AutoPaste] Window state stored successfully');
        console.log('[AutoPaste] Target Window Information:', {
          title: windowInfo.windowTitle,
          class: windowInfo.windowClass,
          processId: windowInfo.processId,
          threadId: windowInfo.threadId,
          handle: windowInfo.windowHandle
        });
      }
      
      // Try to paste
      console.log('[AutoPaste] Attempting paste operation');
      const pasted = windowsPaste.simulatePaste();
      if (!pasted) {
        throw new Error('Paste simulation failed');
      }
      
      console.log('[AutoPaste] Paste operation successful');
      return true;
    } catch (err) {
      console.error(`[AutoPaste] Attempt ${attempt + 1} failed:`, err);
      lastError = err;
      
      if (attempt < maxRetries - 1) {
        console.log(`[AutoPaste] Waiting ${100}ms before next attempt`);
        await delay(100);
      }
    }
  }
  
  console.error('[AutoPaste] All attempts failed:', lastError);
  return false;
}

// Modify the transcription-complete handler
ipcMain.on('transcription-complete', async (event, data) => {
    // Always copy to clipboard first from the main process
    try {
        clipboard.writeText(data.transcript);
        console.log('[AutoPaste] Clipboard updated with:', data.transcript);
    } catch (err) {
        console.error('[AutoPaste] Failed to update clipboard:', err);
        event.reply('autopaste-result', { success: false, error: 'Failed to copy to clipboard' });
        return;
    }

    // Get paste behavior from data or settings
    const settings = loadSettings();
    const pasteBehavior = data.pasteBehavior || settings.pasteBehavior || 'copy';
    console.log(`[AutoPaste] Using paste behavior: ${pasteBehavior}`);
    
    // If we're just copying, we're done
    if (pasteBehavior === 'copy') {
        event.reply('autopaste-result', { success: true });
        return;
    }
    
    // For paste operations, hide our window first
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setAlwaysOnTop(false);
        mainWindow.hide();
        
        // Much longer delay to ensure window is hidden and focus changes properly
        console.log('[AutoPaste] Waiting for window to hide and focus to switch...');
        await delay(800);
    }

    let success = false;
    
    if (process.platform === 'win32' && windowsPaste) {
        // Store window state and get window information
        const windowInfo = windowsPaste.storeWindowState();
        if (windowInfo && windowInfo.success) {
            console.log('[AutoPaste] Target Window Information:', {
                title: windowInfo.windowTitle,
                class: windowInfo.windowClass,
                processId: windowInfo.processId,
                threadId: windowInfo.threadId,
                handle: windowInfo.windowHandle
            });
        }
        
        // Attempt paste with pre-stored state
        success = await attemptAutoPaste(data.transcript, true);
        
        // If paste was successful and we need to press Enter
        if (success && pasteBehavior === 'paste-enter') {
            // Small delay before pressing Enter
            await delay(50);
            
            // Send Enter key
            try {
                const enterSuccess = windowsPaste.simulateEnterPress();
                console.log('[AutoPaste] Enter key press:', enterSuccess ? 'successful' : 'failed');
            } catch (err) {
                console.error('[AutoPaste] Error pressing Enter:', err);
            }
        }
    } else if (process.platform === 'darwin') {
        console.log('[MacPaste] Starting paste operation');
        console.log('[MacPaste] Last active app info:', lastActiveApp);
        
        // Ensure we have stored app info
        if (!lastActiveApp) {
            console.error('[MacPaste] No stored app info available');
            event.reply('autopaste-result', { 
                success: false, 
                error: 'No target application information available' 
            });
            return;
        }
        
        // Single paste attempt without retries
        success = await performMacPaste(
            lastActiveApp, 
            data.transcript, 
            pasteBehavior
        );
        
        // Reset stored app info after paste attempt
        lastActiveApp = null;
    }
    
    // Only show window again if paste failed and not in minimal mode
    if (!success && !data.minimalMode && mainWindow && !mainWindow.isDestroyed()) {
        await delay(100);
        mainWindow.show();
    }
    
    // Notify renderer of paste result
    console.log(`[AutoPaste] Paste operation ${success ? 'successful' : 'failed'}, notifying renderer`);
    event.reply('autopaste-result', {
        success,
        error: success ? null : 'Failed to auto-paste after multiple attempts'
    });
});

// Add improved AppleScript runner
function runAppleScript(script) {
    return new Promise((resolve, reject) => {
        const tmpScriptPath = path.join(app.getPath('temp'), `eva_paste_${Date.now()}.scpt`);
        
        try {
            fs.writeFileSync(tmpScriptPath, script, 'utf8');
            
            exec(`osascript "${tmpScriptPath}"`, {
                encoding: 'utf8',
                timeout: 5000 // 5 second timeout
            }, (error, stdout, stderr) => {
                try {
                    fs.unlinkSync(tmpScriptPath);
                } catch (e) {
                    console.error('[MacPaste] Error cleaning up script file:', e);
                }
                
                if (error) {
                    console.error('[MacPaste] AppleScript error:', error);
                    console.error('[MacPaste] stderr:', stderr);
                    reject(error);
                    return;
                }
                
                resolve(stdout.trim());
            });
        } catch (err) {
            console.error('[MacPaste] Error in runAppleScript:', err);
            try {
                if (fs.existsSync(tmpScriptPath)) {
                    fs.unlinkSync(tmpScriptPath);
                }
            } catch (e) {
                console.error('[MacPaste] Error cleaning up after failure:', e);
            }
            reject(err);
        }
    });
}

// Update the performMacPaste function
async function performMacPaste(storedAppInfo, transcript, pasteBehavior) {
    const [appName, bundleId, appPath] = storedAppInfo;
    console.log('[MacPaste] Attempting paste with stored app info:', { appName, bundleId, appPath });
    
    // Hide EVA window using Electron's native API
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.hide();
        await delay(200); // Wait for window to hide
    }
    
    const pasteScript = `
    tell application "System Events"
        try
            -- Try bundle ID first if available
            if "${bundleId}" is not "" then
                tell application id "${bundleId}" to activate
            else
                tell application "${appName}" to activate
            end if
            delay 0.3
            
            -- Verify activation
            set frontAppName to name of first application process whose frontmost is true
            if frontAppName is equal to "${appName}" then
                -- Paste operation
                keystroke "v" using command down
                delay 0.1
                
                ${pasteBehavior === 'paste-enter' ? 'key code 36 -- Enter key' : ''}
                
                return "success"
            else
                return "activation_failed: " & frontAppName
            end if
        on error errMsg
            return "error: " & errMsg
        end try
    end tell
    `;
    
    try {
        const result = await runAppleScript(pasteScript);
        console.log('[MacPaste] Paste result:', result);
        return result === "success";
    } catch (err) {
        console.error('[MacPaste] Error:', err);
        return false;
    }
}

// Update the handle-transcription handler
ipcMain.on('handle-transcription', async (event, data) => {
    console.log('[AutoPaste] Received handle-transcription event from renderer:', data);
    
    // Skip all operations if no speech was detected
    if (data.transcript === '[No speech detected]') {
        console.log('[AutoPaste] No speech detected, skipping paste/copy operations');
        event.reply('autopaste-result', { success: true });
        return;
    }
    
    // Always copy to clipboard first from the main process
    try {
        clipboard.writeText(data.transcript);
        console.log('[AutoPaste] Clipboard updated with:', data.transcript);
    } catch (err) {
        console.error('[AutoPaste] Failed to update clipboard:', err);
        event.reply('autopaste-result', { success: false, error: 'Failed to copy to clipboard' });
        return;
    }

    // Get paste behavior from data or settings
    const settings = loadSettings();
    const pasteBehavior = data.pasteBehavior || settings.pasteBehavior || 'copy';
    console.log(`[AutoPaste] Using paste behavior: ${pasteBehavior}`);
    
    // If we're just copying, we're done
    if (pasteBehavior === 'copy') {
        event.reply('autopaste-result', { success: true });
        return;
    }
    
    // For paste operations, hide our window first and ensure it's not always on top
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setAlwaysOnTop(false);
        await delay(100); // Short delay before proceeding
    }

    let success = false;
    
    if (process.platform === 'win32' && windowsPaste) {
        // Store window state and get window information
        const windowInfo = windowsPaste.storeWindowState();
        if (windowInfo && windowInfo.success) {
            console.log('[AutoPaste] Target Window Information:', {
                title: windowInfo.windowTitle,
                class: windowInfo.windowClass,
                processId: windowInfo.processId,
                threadId: windowInfo.threadId,
                handle: windowInfo.windowHandle
            });
        }
        
        // Attempt paste with pre-stored state
        success = await attemptAutoPaste(data.transcript, true);
        
        // If paste was successful and we need to press Enter
        if (success && pasteBehavior === 'paste-enter') {
            // Small delay before pressing Enter
            await delay(50);
            
            // Send Enter key
            try {
                const enterSuccess = windowsPaste.simulateEnterPress();
                console.log('[AutoPaste] Enter key press:', enterSuccess ? 'successful' : 'failed');
            } catch (err) {
                console.error('[AutoPaste] Error pressing Enter:', err);
            }
        }
    } else if (process.platform === 'darwin') {
        console.log('[MacPaste] Starting paste operation');
        console.log('[MacPaste] Last active app info:', lastActiveApp);
        
        // Ensure we have stored app info
        if (!lastActiveApp) {
            console.error('[MacPaste] No stored app info available');
            event.reply('autopaste-result', { 
                success: false, 
                error: 'No target application information available' 
            });
            return;
        }
        
        // Single paste attempt without retries
        success = await performMacPaste(
            lastActiveApp, 
            data.transcript, 
            pasteBehavior
        );
        
        // Reset stored app info after paste attempt
        lastActiveApp = null;
    }
    
    // Only show window again if paste failed and not in minimal mode
    if (!success && !data.minimalMode && mainWindow && !mainWindow.isDestroyed()) {
        await delay(100);
        mainWindow.show();
    }
    
    // Notify renderer of paste result
    console.log(`[AutoPaste] Paste operation ${success ? 'successful' : 'failed'}, notifying renderer`);
    event.reply('autopaste-result', {
        success,
        error: success ? null : 'Failed to auto-paste after multiple attempts'
    });
});