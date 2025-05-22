// Development commit 0
const path = require('path');
const fs = require('fs');

console.log('Testing native module...');

// Define all possible module paths
const possiblePaths = [
  // Development path
  path.join(__dirname, 'build', 'Release', 'windows_paste.node'),
  // Resources backup path
  path.join(__dirname, 'resources', 'windows_paste.node'),
  // Production paths (for testing in packaged app)
  path.join(__dirname, '..', 'app.asar.unpacked', 'build', 'Release', 'windows_paste.node'),
  path.join(__dirname, '..', 'resources', 'build', 'Release', 'windows_paste.node'),
  path.join(__dirname, '..', 'resources', 'resources', 'windows_paste.node')
];

console.log('Checking for native module in possible locations:');
let moduleFound = false;
let modulePath = null;

// Check each path
for (const path of possiblePaths) {
  if (fs.existsSync(path)) {
    console.log(`✓ FOUND: ${path}`);
    moduleFound = true;
    modulePath = path;
  } else {
    console.log(`✗ NOT FOUND: ${path}`);
  }
}

if (!moduleFound) {
  console.error('ERROR: Native module not found in any expected location');
  console.error('Please run "npm run build-native" to build the module first.');
  process.exit(1);
}

// Try to load the module
try {
  console.log(`Loading native module from: ${modulePath}`);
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
    
    // Get file size
    const stats = fs.statSync(modulePath);
    console.log(`Module size: ${stats.size} bytes`);
    
    console.log('\nAvailable functions:');
    for (const funcName of requiredFunctions) {
      console.log(`- ${funcName}`);
    }
  } else {
    console.error('\nERROR: Module is missing required functions');
    process.exit(1);
  }
  
} catch (error) {
  console.error('\nERROR: Failed to load native module:', error.message);
  process.exit(1);
} 