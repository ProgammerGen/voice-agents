# -*- mode: python ; coding: utf-8 -*-
from PyInstaller.utils.hooks import collect_submodules
from PyInstaller.utils.hooks import collect_all

import os
import sys

datas = [
    ('.env', '.'),
    ('voice_capture.py', '.'),
    ('llm_provider.py', '.'), 
    ('planner_wrappers.py', '.'),
    ('window_classifier.py', '.')
]

binaries = []

# Core dependencies based on actual imports
hiddenimports = [
    # Core app files
    'voice_capture', 'llm_provider', 'planner_wrappers', 'window_classifier',
    
    # Server dependencies
    'fastapi', 'uvicorn', 
    
    # Common utilities
    'argparse', 'logging', 'codecs', 'locale', 'json', 'aiohttp',
    
    # Audio processing
    'sounddevice', 'pyaudio', 'wave',
    
    # Numpy core (only what's needed)
    'numpy', 'numpy.core.multiarray',

    # PyAV (used by faster-whisper for audio decoding)
    'av', 'av.video', 'av.video.reformatter'
]

# LangChain components we actually use
langchain_imports = [
    'langchain_core.prompts',
    'langchain_core.language_models',
    'langchain_core.output_parsers',
    'langchain_anthropic',
    'langchain_openai',
    'langchain_groq',
    'langchain_google_genai',
    'langchain_ollama'
]

for module in langchain_imports:
    hiddenimports += collect_submodules(module)

# Core packages with their dependencies
tmp_ret = collect_all('sounddevice')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]
tmp_ret = collect_all('faster_whisper')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]
tmp_ret = collect_all('pyaudio')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]
tmp_ret = collect_all('websockets')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]

# Ensure NumPy is fully collected
tmp_ret = collect_all('numpy')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]

# HTTP and utility libraries
tmp_ret = collect_all('aiohttp')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]
tmp_ret = collect_all('requests')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]
tmp_ret = collect_all('python-dotenv')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]
tmp_ret = collect_all('pydantic')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]

# Platform-specific options
is_mac = sys.platform == 'darwin'

a = Analysis(
    ['server.py'],
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)


pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='eva',
    debug=False,
    bootloader_ignore_signals=False,
    strip=True if is_mac else False,  # Strip symbols on macOS
    upx=True,
    upx_exclude=['vcruntime140.dll', 'python*.dll', 'VCRUNTIME140.dll'],
    runtime_tmpdir=None,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity='-' if is_mac else None,
    entitlements_file='../electron-app/build/entitlements.mac.plist' if is_mac else None,
)

if is_mac:
    # Create macOS app bundle
    app = BUNDLE(
        exe,
        name='eva.app',
        icon=None,  # Add your .icns file path here if you have one
        bundle_identifier='com.eva.app',
        info_plist={
            'NSHighResolutionCapable': 'True',
            'LSBackgroundOnly': 'True',  # Run as background app
            'CFBundleName': 'EVA',
            'CFBundleDisplayName': 'EVA',
            'CFBundleVersion': '1.0.0',
        }
    )