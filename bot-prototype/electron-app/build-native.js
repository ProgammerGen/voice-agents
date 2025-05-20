// Development commit 0
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

function buildNativeModule() {
  console.log('Building native module...');
  
  const platform = process.platform;
  const isWindows = platform === 'win32';
  
  if (!isWindows) {
    console.log('Skipping native module build - only required for Windows');
    return;
  }
  
  const moduleName = 'native_paste';
  
  try {
    // Ensure node-gyp is installed
    console.log('Checking node-gyp installation...');
    try {
      execSync('node-gyp --version', { stdio: 'inherit' });
    } catch (error) {
      console.log('Installing node-gyp globally...');
      execSync('npm install -g node-gyp', { stdio: 'inherit' });
    }
    
    // Verify source file exists
    const sourceFile = path.join(__dirname, 'native', 'windows_paste.cc');
    if (!fs.existsSync(sourceFile)) {
      throw new Error(`Source file not found: ${sourceFile}`);
    }
    console.log(`Source file found: ${sourceFile}`);
    
    // Clean previous build
    console.log('Cleaning previous build...');
    execSync('node-gyp clean', { stdio: 'inherit' });
    
    // Configure the build
    console.log('Configuring build...');
    execSync('node-gyp configure', { stdio: 'inherit' });
    
    // Build the module
    console.log('Building native module...');
    execSync('node-gyp rebuild', { stdio: 'inherit' });
    
    // Verify the build output exists
    const buildOutputPath = path.join(__dirname, 'build', 'Release', `${moduleName}.node`);
    if (fs.existsSync(buildOutputPath)) {
      console.log(`Native module built successfully: ${buildOutputPath}`);
      
      // Get file size for logging
      const stats = fs.statSync(buildOutputPath);
      console.log(`Module size: ${stats.size} bytes`);
      
      // Create a copy in the resources directory for easier access in production
      const resourcesDir = path.join(__dirname, 'resources');
      if (!fs.existsSync(resourcesDir)) {
        fs.mkdirSync(resourcesDir, { recursive: true });
      }
      
      const resourceCopy = path.join(resourcesDir, `${moduleName}.node`);
      fs.copyFileSync(buildOutputPath, resourceCopy);
      console.log(`Created backup copy at: ${resourceCopy}`);
    } else {
      throw new Error(`Build failed: ${buildOutputPath} not found`);
    }
  } catch (error) {
    console.error('Error building native module:', error.message);
    process.exit(1);
  }
}

// Execute the build function
buildNativeModule(); 