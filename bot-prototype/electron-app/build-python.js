// Development commit 0
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

function buildPython() {
  const pythonDir = path.join(__dirname, '..', 'python-backend');
  const buildDir = path.join(pythonDir, 'dist');
  const venvPath = path.join(pythonDir, 'venv');
  const isWindows = process.platform === 'win32';
  const isMac = process.platform === 'darwin';
  
  // Platform-specific paths
  const pythonExecutable = path.join(
    venvPath,
    isWindows ? 'Scripts\\python.exe' : 'bin/python'
  );
  
  // Get site-packages path
  let sitePackagesPath;
  if (isWindows) {
    sitePackagesPath = path.join(venvPath, 'Lib', 'site-packages');
  } else {
    // Find the Python version directory
    const libPath = path.join(venvPath, 'lib');
    const pythonDirs = fs.readdirSync(libPath).filter(dir => dir.startsWith('python3.'));
    if (pythonDirs.length === 0) {
      throw new Error('Could not find Python directory in venv/lib');
    }
    sitePackagesPath = path.join(libPath, pythonDirs[0], 'site-packages');
  }
  
  console.log('Building Python backend...');
  console.log('Python directory:', pythonDir);
  console.log('Build output directory:', buildDir);
  console.log('Using Python from:', pythonExecutable);
  
  // Note about native module
  if (isWindows) {
    console.log('Note: The Windows native module (windows_paste.cc) will be built separately using build-native.js');
  }
  
  // Common environment variables
  const envVars = {
    ...process.env,
    PYTHONPATH: pythonDir
  };
  
  try {
    // Clean up old build
    if (fs.existsSync(buildDir)) {
      console.log('Removing old build...');
      fs.rmSync(buildDir, { recursive: true, force: true });
    }

    // Build directly from the optimized spec file
    console.log('Building from optimized eva.spec...');
    execSync(`"${pythonExecutable}" -m PyInstaller eva.spec`, {
      cwd: pythonDir,
      stdio: 'inherit',
      shell: true,
      env: envVars
    });

    // Verify the build
    const exeName = isMac ? 'eva' : 'eva.exe';
    const exePath = path.join(buildDir, exeName);
    if (!fs.existsSync(exePath)) {
      throw new Error(`Build failed - executable not found at ${exePath}`);
    }
    
    console.log('Build successful:', exePath);
    console.log('File size:', fs.statSync(exePath).size, 'bytes');

  } catch (error) {
    console.error('Build failed:', error);
    process.exit(1);
  }
}

buildPython();