// Development commit 0
const path = require('path');
const fs = require('fs');
const { app } = require('electron');

// This script is designed to be run in the packaged application
// to verify the native module is correctly included and loadable

console.log('=== Native Module Verification Tool ===');
console.log('Application path:', app.getAppPath());
console.log('Resources path:', process.resourcesPath);
console.log('App data path:', app.getPath('userData'));
console.log('Platform:', process.platform);
console.log('Architecture:', process.arch);

// Only proceed on Windows
if (process.platform !== 'win32') {
  console.log('This verification is only needed on Windows platforms');
  process.exit(0);
}

// Define all possible module paths in the packaged application
const possiblePaths = [
  // Main paths
  path.join(process.resourcesPath, 'app.asar.unpacked', 'build', 'Release', 'windows_paste.node'),
  path.join(process.resourcesPath, 'build', 'Release', 'windows_paste.node'),
  path.join(process.resourcesPath, 'resources', 'windows_paste.node'),
  // Alternative paths
  path.join(app.getAppPath(), '..', 'build', 'Release', 'windows_paste.node'),
  path.join(app.getAppPath(), '..', 'resources', 'windows_paste.node')
];

console.log('\nChecking for native module in possible locations:');
let moduleFound = false;
let modulePath = null;

// Check each path
for (const checkPath of possiblePaths) {
  try {
    if (fs.existsSync(checkPath)) {
      console.log(`✓ FOUND: ${checkPath}`);
      moduleFound = true;
      modulePath = checkPath;
      
      // Get file details
      const stats = fs.statSync(checkPath);
      console.log(`  - Size: ${stats.size} bytes`);
      console.log(`  - Created: ${stats.birthtime}`);
      console.log(`  - Modified: ${stats.mtime}`);
    } else {
      console.log(`✗ NOT FOUND: ${checkPath}`);
    }
  } catch (error) {
    console.log(`✗ ERROR checking ${checkPath}: ${error.message}`);
  }
}

if (!moduleFound) {
  console.error('\nERROR: Native module not found in any expected location');
  process.exit(1);
}

// Try to load the module
try {
  console.log(`\nLoading native module from: ${modulePath}`);
  const windowsPaste = require(modulePath);
  
  // Check if the expected functions exist
  console.log('Checking module functions:');
  
  const requiredFunctions = [
    'simulatePaste',
    'storeWindowState',
    'simulateEnterPress'
  ];
  
  let allFunctionsFound = true;
  
  for (const funcName of requiredFunctions) {
    if (typeof windowsPaste[funcName] === 'function') {
      console.log(`✓ Function found: ${funcName}`);
    } else {
      console.error(`✗ Function missing: ${funcName}`);
      allFunctionsFound = false;
    }
  }
  
  if (allFunctionsFound) {
    console.log('\nSUCCESS: Native module loaded and verified successfully!');
  } else {
    console.error('\nERROR: Module is missing required functions');
    process.exit(1);
  }
  
} catch (error) {
  console.error('\nERROR: Failed to load native module:', error.message);
  process.exit(1);
}

// Add this script to package.json scripts
console.log('\nTo add this verification to package.json, add:');
console.log('"verify-native": "electron verify-packaged-module.js"'); 