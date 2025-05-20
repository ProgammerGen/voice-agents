# Development commit 0
import os
import sys
import socket
from typing import Optional
import codecs
import locale
import time
import json
import logging
import argparse
import threading
import traceback
import platform
import subprocess
from pathlib import Path
from dotenv import load_dotenv
from fastapi import FastAPI, WebSocket
from voice_capture import VoiceRecorder
import uvicorn
import json
from datetime import datetime
from faster_whisper import WhisperModel
import logging
import os
import sys
from planner_wrappers import TavilyWrapper, OllamaWrapper, PerplexityWrapper
import asyncio
from llm_provider import BrowserAgent
import re
import argparse
import pickle
from pathlib import Path
from window_classifier import classify_window
import sounddevice as sd
import time

# Handle OpenMP conflict on Intel Macs
def is_intel_mac():
    """Detect if running on an Intel Mac"""
    if sys.platform != 'darwin':
        return False
        
    # Check processor type
    try:
        output = subprocess.check_output(['sysctl', '-n', 'machdep.cpu.brand_string']).decode('utf-8').strip()
        return 'Intel' in output
    except:
        # Fallback detection method if sysctl fails
        try:
            return platform.processor() == 'i386' or 'Intel' in platform.processor()
        except:
            return False

# Set OpenMP environment variable for Intel Macs to prevent conflicts
if is_intel_mac():
    if 'KMP_DUPLICATE_LIB_OK' not in os.environ:
        os.environ['KMP_DUPLICATE_LIB_OK'] = 'TRUE'
        os.environ['OMP_NUM_THREADS'] = '1'  # Also limit OpenMP threads to prevent thread explosion

# Force CPU-only mode before any torch operations
os.environ['CUDA_VISIBLE_DEVICES'] = '-1'
os.environ['TORCH_CUDA_ARCH_LIST'] = ''

# Load environment variables from .env file at the beginning
load_dotenv()

# Set up Playwright browser path for frozen executables
if getattr(sys, 'frozen', False):
    playwright_dir = os.path.join(sys._MEIPASS, 'playwright')
    os.environ['PLAYWRIGHT_BROWSERS_PATH'] = playwright_dir

# Force UTF-8 encoding for stdout/stderr
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
else:
    # Fallback for older Python versions
    if sys.platform == 'win32':
        sys.stdout = codecs.getwriter('utf-8')(sys.stdout.buffer)
        sys.stderr = codecs.getwriter('utf-8')(sys.stderr.buffer)

# Set locale to use UTF-8
try:
    locale.setlocale(locale.LC_ALL, 'en_US.UTF-8')
except locale.Error:
    try:
        locale.setlocale(locale.LC_ALL, '')  # Use system default locale
    except locale.Error:
        pass  # If all attempts fail, continue with default encoding

# Set up logging
def setup_logging():
    # Create logs directory in user's AppData (or equivalent)
    if sys.platform == 'win32':
        log_dir = os.path.join(os.environ.get('APPDATA', '.'), 'EVA', 'logs')
    elif sys.platform == 'darwin':
        log_dir = os.path.join(os.path.expanduser('~/Library/Application Support'), 'EVA', 'logs')
    else:
        log_dir = os.path.join(os.path.expanduser('~/.config'), 'EVA', 'logs')
    
    os.makedirs(log_dir, exist_ok=True)
    log_file = os.path.join(log_dir, 'eva.log')
    
    # Ensure logger is configured only once
    logger = logging.getLogger(__name__) # Get logger by name
    if not logger.hasHandlers(): # Check if handlers are already added
        logger.setLevel(logging.DEBUG)
        formatter = logging.Formatter('%(asctime)s - %(levelname)s - %(message)s')
        
        # Console Handler (handling potential encoding issues)
        try:
            if hasattr(sys.stdout, 'reconfigure'):
                sys.stdout.reconfigure(encoding='utf-8')
                sys.stderr.reconfigure(encoding='utf-8')
                ch = logging.StreamHandler(sys.stdout)
            elif sys.platform == 'win32':
                 ch = logging.StreamHandler(codecs.getwriter('utf-8')(sys.stdout.buffer))
            else:
                 ch = logging.StreamHandler(sys.stdout)
            ch.setFormatter(formatter)
            logger.addHandler(ch)
        except Exception as e:
            print(f"Warning: Could not configure console logging handler with UTF-8: {e}")
            # Fallback to basic stream handler if reconfiguration fails
            if not any(isinstance(h, logging.StreamHandler) for h in logger.handlers):
                 logger.addHandler(logging.StreamHandler())
        
        # File Handler
        try:
            fh = logging.FileHandler(log_file, encoding='utf-8')
            fh.setFormatter(formatter)
            logger.addHandler(fh)
        except Exception as e:
            print(f"Error: Could not configure file logging handler: {e}")
            
    return logger

logger = setup_logging()

def main():
    """Main entry point for the application"""
    # Call freeze_support() to properly handle multiprocessing in frozen executables
    try:
        from multiprocessing import freeze_support
        freeze_support()
    except ImportError:
        pass
    
    # Parse command-line arguments
    parser = argparse.ArgumentParser(prog='EVA')
    parser.add_argument('--force-init', action='store_true', 
                      help='Force full model initialization')
    parser.add_argument('--skip-init', action='store_true',
                      help='Skip initialization if cached')
    parser.add_argument('--port', type=int, required=True,
                      help='Port to run the server on')

    try:
        # Only parse known args to ignore any extra arguments
        args, unknown = parser.parse_known_args()
        if unknown:
            logger.warning(f"Ignoring unknown arguments: {unknown}")
    except Exception as e:
        logger.error(f"Error parsing arguments: {e}")
        sys.exit(1)  # Exit if we can't get the port
    
    # Create FastAPI app
    app = FastAPI()
    
    # Initialize recorder
    logger.info("Initializing voice recorder...")
    recorder = VoiceRecorder()
    
    # Log microphone device details
    if hasattr(recorder, 'selected_device') and recorder.selected_device is not None:
        logger.info(f"✓ Microphone initialized successfully (device ID: {recorder.selected_device})")
        try:
            device_info = sd.query_devices(recorder.selected_device)
            logger.info(f"Microphone details: {device_info['name']} ({device_info.get('hostapi_name', 'unknown hostapi')})")
        except Exception as e:
            logger.warning(f"Could not query microphone details: {e}")
    else:
        logger.warning("⚠ Microphone initialization issue - no device selected")
    
    # Initialize Whisper model
    logger.info("Initializing Whisper model...")
    try:
        # Load model configuration from environment variables or use defaults
        model_config = {
            "size": os.getenv("WHISPER_MODEL_SIZE", "tiny"),
            "device": os.getenv("WHISPER_DEVICE_TYPE", "cpu"),
            "compute_type": os.getenv("WHISPER_COMPUTE_TYPE", "int8")
        }
        
        if args.skip_init:
            logger.info("Using cached model initialization...")
        
        # Initialize the model with the configuration
        logger.info(f"Loading Whisper model with configuration: {model_config}")
        whisper_model = WhisperModel(
            model_config["size"], 
            device=model_config["device"], 
            compute_type=model_config["compute_type"],
            cpu_threads=1 # Force single thread to prevent multiprocessing issues
        )
        
    except Exception as e:
        logger.warning(f"Error initializing model: {e}")
        model_config = {
            "size": "tiny",
            "device": "cpu",
            "compute_type": "int8"
        }
        logger.info(f"Loading fallback Whisper model with configuration: {model_config}")
        whisper_model = WhisperModel(
            model_config["size"], 
            device=model_config["device"], 
            compute_type=model_config["compute_type"],
            cpu_threads=1
        )

    logger.info(f"Whisper model initialized: {model_config}")
    
    # Create the WebSocketManager instance
    websocket_manager = WebSocketManager(recorder, whisper_model, model_config)

    @app.websocket("/ws")
    async def websocket_endpoint(websocket: WebSocket):
        await websocket.accept()
        logger.info("WebSocket client connected")
        try:
            while True:
                raw_message = await websocket.receive_text()
                logger.debug(f"Received raw message: {raw_message}")
                message = json.loads(raw_message)
                logger.debug(f"Parsed message: {message}")
                await websocket_manager.handle_message(websocket, message)
        except json.JSONDecodeError as e:
            print(f"JSON decode error: {e}")
            await websocket.send_json({
                "status": "error",
                "message": "Invalid JSON message",
                "timestamp": datetime.now().isoformat()
            })
        except Exception as e:
            print(f"Error: {e}")
            try:
                error_response = {"status": "error", "message": str(e), "timestamp": datetime.now().isoformat()}
                await websocket.send_json(error_response)
                print(f"Sent error response: {error_response}")
            except:
                pass

    @app.get("/debug/preferences")
    async def get_preferences():
        """Debug endpoint to check current preferences state"""
        return {"preferences": websocket_manager.preferences}
    
    @app.get("/debug/microphone")
    async def check_microphone():
        """Debug endpoint to check microphone status"""
        try:
            devices = sd.query_devices()
            default_device = None
            try:
                default_device = sd.query_devices(kind='input')
            except Exception as e:
                logger.error(f"Error querying default input device: {e}")
            
            # Try a brief test record to validate microphone
            test_ok = False
            error_msg = None
            try:
                logger.info("Testing microphone with brief recording...")
                # Save current state
                was_recording = recorder.recording
                old_frames = recorder.frames.copy() if recorder.frames else []
                
                # Start a short test recording
                recorder.start_recording()
                time.sleep(0.5)  # Record for half a second
                test_file = recorder.stop_recording()
                
                # Restore state
                recorder.recording = was_recording
                recorder.frames = old_frames
                
                if test_file and os.path.exists(test_file):
                    file_size = os.path.getsize(test_file)
                    test_ok = file_size > 1000  # At least 1KB
                    
                    # Clean up test file
                    try:
                        os.remove(test_file)
                    except:
                        pass
                    
                    logger.info(f"Microphone test result: {'OK' if test_ok else 'Failed'} (size: {file_size} bytes)")
                else:
                    error_msg = "No test file was created"
                    logger.warning("Microphone test failed - no file created")
            except Exception as e:
                error_msg = str(e)
                logger.error(f"Error during microphone test: {e}", exc_info=True)
            
            return {
                "status": "ok" if test_ok else "error",
                "microphone": {
                    "selected_device": recorder.selected_device if hasattr(recorder, 'selected_device') else None,
                    "sample_rate": recorder.sample_rate,
                    "channels": recorder.channels,
                    "test_recording": "success" if test_ok else "failed",
                    "error": error_msg
                },
                "devices": [
                    {
                        "id": i,
                        "name": d.get("name", "Unknown"),
                        "input_channels": d.get("max_input_channels", 0),
                        "output_channels": d.get("max_output_channels", 0),
                        "default": (default_device is not None and default_device.get("index") == i),
                        "selected": (hasattr(recorder, 'selected_device') and recorder.selected_device == i)
                    }
                    for i, d in enumerate(devices)
                    if i < 20  # Limit to first 20 devices
                ]
            }
        except Exception as e:
            logger.error(f"Error in microphone diagnostics: {e}", exc_info=True)
            return {
                "status": "error",
                "error": str(e)
            }
    
    # Run the server on the specified port
    logger.info(f"Starting server on port {args.port}")
    try:
        uvicorn.run(app, host="127.0.0.1", port=args.port)
    except Exception as e:
        logger.error(f"Failed to start server: {e}")
        sys.exit(1)

class WebSocketManager:
    def __init__(self, recorder, whisper_model, model_config):
        self.logger = logging.getLogger(__name__) # Get logger instance
        self.voice_capture = recorder  # Get the passed recorder instance
        self.whisper_model = whisper_model  # Get the passed model
        self.model_config = model_config  # Store the model config
        
        # Initialize based on environment variable but allow override
        self.planner_type = os.getenv('PLANNER_TYPE', 'tavily').lower()
        self.config_file = 'planner_config.json'
        self.load_config()
        self.init_planner()
        
        self.logger.info(f"Using {self.planner_type} for action planning")
        
        self.transcript_streaming_complete = asyncio.Event()
        self.preferences = {
            'generateActionPlan': False,
            'showActionPlan': False,
            'executeActionPlan': False
        }
        self.logger.info(f"Initial preferences state: {self.preferences}")
        self.browser_agent = None
        self.max_recording_length = 600
        self.max_file_size = 100 * 1024 * 1024
        self.keep_recordings = os.getenv('KEEP_RECORDINGS', 'false').lower() == 'true'
        if self.keep_recordings:
            self.logger.info("Debug mode: Keeping recording files after transcription")

    def load_config(self):
        """Load saved configuration if it exists"""
        try:
            if os.path.exists(self.config_file):
                with open(self.config_file, 'r') as f:
                    config = json.load(f)
                    self.planner_type = config.get('planner_type', self.planner_type)
                    # Load service-specific API keys
                    self.api_keys = config.get('api_keys', {
                        'tavily': os.getenv('TAVILY_API_KEY', ''),
                        'perplexity': os.getenv('PERPLEXITY_API_KEY', '')
                        # Ollama doesn't use an API key
                    })
                    self.logger.info(f"Loaded saved planner type: {self.planner_type}")
            else:
                # Initialize default API keys from environment
                self.api_keys = {
                    'tavily': os.getenv('TAVILY_API_KEY', ''),
                    'perplexity': os.getenv('PERPLEXITY_API_KEY', '')
                }
        except Exception as e:
            self.logger.error(f"Error loading config: {e}")
            self.api_keys = {
                'tavily': os.getenv('TAVILY_API_KEY', ''),
                'perplexity': os.getenv('PERPLEXITY_API_KEY', '')
            }

    def save_config(self):
        """Save current configuration"""
        try:
            with open(self.config_file, 'w') as f:
                json.dump({
                    'planner_type': self.planner_type,
                    'api_keys': self.api_keys
                }, f)
            self.logger.info("Saved planner configuration")
        except Exception as e:
            self.logger.error(f"Error saving config: {e}")

    def init_planner(self):
        """Initialize the appropriate planner based on planner_type"""
        if self.planner_type == 'tavily':
            self.planner = TavilyWrapper()
            if self.api_keys.get('tavily'):
                self.planner.update_api_key(self.api_keys['tavily'])
        elif self.planner_type == 'perplexity':
            self.planner = PerplexityWrapper()
            if self.api_keys.get('perplexity'):
                self.planner.update_api_key(self.api_keys['perplexity'])
        elif self.planner_type == 'ollama':
            self.planner = OllamaWrapper()
        else:
            raise ValueError(f"Unsupported planner type: {self.planner_type}")

    async def handle_message(self, websocket: WebSocket, message: dict):
        try:
            message_type = message.get('type')
            self.logger.debug(f"Received message type: {message_type}")

            if message_type == 'ping':
                await websocket.send_json({
                    "status": "pong",
                    "timestamp": datetime.now().isoformat()
                })
                return
            
            if message_type == 'update_preferences':
                old_prefs = self.preferences.copy()
                prefs = message.get('preferences', {})
                self.preferences.update({
                    'generateActionPlan': bool(prefs.get('generateActionPlan', False)),
                    'showActionPlan': bool(prefs.get('showActionPlan', False)),
                    'executeActionPlan': bool(prefs.get('executeActionPlan', False))
                })
                self.logger.info(f"Preferences updated:")
                self.logger.info(f"  Old: {old_prefs}")
                self.logger.info(f"  New: {self.preferences}")
                return

            if message_type == 'transcript_streaming_complete':
                self.logger.info("Received transcript streaming complete signal")
                self.transcript_streaming_complete.set()
                return

            if message_type == 'update_planner':
                planner_type = message.get('plannerType')
                if planner_type in ['tavily', 'ollama', 'perplexity']:
                    old_type = self.planner_type
                    self.planner_type = planner_type
                    self.init_planner()
                    self.save_config()
                    self.logger.info(f"Planner type updated from {old_type} to: {self.planner_type}")
                    await websocket.send_json({
                        "status": "planner_updated",
                        "planner_type": self.planner_type,
                        "has_api_key": bool(self.api_keys.get(self.planner_type, False)),
                        "timestamp": datetime.now().isoformat()
                    })
                return

            if message_type == 'update_api_key':
                service = message.get('service')
                api_key = message.get('apiKey')
                if service in ['tavily', 'perplexity'] and api_key:
                    self.api_keys[service] = api_key
                    self.save_config()
                    if service == self.planner_type:
                        self.planner.update_api_key(api_key)
                    self.logger.info(f"API key updated for {service}")
                    await websocket.send_json({
                        "status": "api_key_updated",
                        "service": service,
                        "timestamp": datetime.now().isoformat()
                    })
                return

            command = message.get('command')
            if not command:
                self.logger.warning("Received message with no command")
                return
            
            if command == 'start':
                window_info = message.get('windowInfo')
                if window_info:
                    self.logger.info(f"Received window info: {window_info}")
                    classification = classify_window(window_info)
                    self.logger.info(f"Window classification: {classification}")
                
                self.logger.info("Starting recording...")
                self.voice_capture.start_recording()
                self.logger.info("Started recording")
                response = {"status": "recording_started", "timestamp": datetime.now().isoformat()}
                await websocket.send_json(response)
                self.logger.debug(f"Sent response: {response}")
            elif command == 'stop':
                self.logger.info("Stopping recording...")
                filename = self.voice_capture.stop_recording()
                self.logger.info(f"Stopped recording, saved as: {filename}")
                
                try:
                    if not filename or not os.path.exists(filename):
                        error_msg = "No audio was recorded or the file wasn't saved properly."
                        if not filename:
                            error_msg = "No audio was recorded. Please check your microphone permissions and connection."
                        self.logger.error(f"Recording file issue: {error_msg}")
                        await websocket.send_json({
                            "status": "error",
                            "error": error_msg,
                            "details": "Make sure your microphone is connected and has proper permissions.",
                            "timestamp": datetime.now().isoformat()
                        })
                        return
                    
                    file_size = os.path.getsize(filename)
                    self.logger.info(f"Recording file size: {file_size / 1024 / 1024:.2f}MB")
                    if file_size < 1024:  # Less than 1KB
                        error_msg = "Recording file is too small (less than 1KB). Microphone may not be capturing audio."
                        self.logger.error(error_msg)
                        await websocket.send_json({
                            "status": "error",
                            "error": error_msg,
                            "details": "Please check your microphone connections and system permissions.",
                            "timestamp": datetime.now().isoformat()
                        })
                        return
                    
                    if file_size > self.max_file_size:
                        error_msg = f"Recording file too large: {file_size / 1024 / 1024:.2f}MB"
                        self.logger.error(error_msg)
                        await websocket.send_json({
                            "status": "error",
                            "error": error_msg,
                            "timestamp": datetime.now().isoformat()
                        })
                        return
                    
                    self.logger.info("Starting transcription...")
                    try:
                        self.logger.debug(f"Processing file: {filename}")
                        await websocket.send_json({
                            "status": "processing",
                            "message": "Converting audio to text...",
                            "timestamp": datetime.now().isoformat()
                        })
                        
                        transcription_params = {
                            "beam_size": 5,
                            "language": "en",
                            "initial_prompt": "Convert speech to text.",
                            "condition_on_previous_text": True,
                            "vad_filter": True,
                            "vad_parameters": {
                                "min_silence_duration_ms": 5000,
                                "max_speech_duration_s": 600,
                                "min_speech_duration_ms": 50,
                                "threshold": 0.35
                            }
                        }
                        
                        if self.logger.isEnabledFor(logging.DEBUG):
                            self.logger.debug(f"Transcription parameters: {json.dumps(transcription_params)}")
                        
                        audio_duration = file_size / 32000  # Approximation
                        transcription_start_time = time.perf_counter()
                        
                        try:
                            # Run the transcription in a thread to avoid blocking
                            segments, info = await asyncio.to_thread(
                                lambda: self.whisper_model.transcribe(
                                    filename,
                                    beam_size=transcription_params["beam_size"],
                                    language=transcription_params["language"],
                                    initial_prompt=transcription_params["initial_prompt"],
                                    condition_on_previous_text=transcription_params["condition_on_previous_text"],
                                    vad_filter=transcription_params["vad_filter"],
                                    vad_parameters=transcription_params["vad_parameters"]
                                )
                            )
                        except Exception as transcription_error:
                            self.logger.error(f"Transcription failed in thread: {transcription_error}", exc_info=True)
                            raise transcription_error
                        
                        transcription_duration = time.perf_counter() - transcription_start_time
                        
                        self.logger.debug("Raw segments received from model")
                        await websocket.send_json({
                            "status": "processing",
                            "message": "Processing transcription...",
                            "timestamp": datetime.now().isoformat()
                        })
                        
                        transcript_parts = []
                        segment_count = 0
                        current_transcript = ""
                        
                        for segment in segments:
                            segment_count += 1
                            if segment.text.strip() and segment.no_speech_prob < 0.5:
                                transcript_parts.append(segment.text.strip())
                                current_transcript = " ".join(transcript_parts)
                                await websocket.send_json({
                                    "status": "streaming_update",
                                    "text": current_transcript,
                                    "timestamp": datetime.now().isoformat()
                                })
                                if self.logger.isEnabledFor(logging.DEBUG):
                                    self.logger.debug(f"Segment: start={segment.start:.2f}s, end={segment.end:.2f}s, confidence={1-segment.no_speech_prob:.2f}")
                        
                        self.logger.debug(f"Processed {segment_count} segments")
                        transcript = " ".join(transcript_parts)
                        if not transcript.strip():
                            transcript = "[No speech detected]"
                            self.logger.warning("No valid speech segments found in recording")
                        
                        rtf = transcription_duration / audio_duration if audio_duration > 0 else 0
                        chars_per_second = len(transcript) / transcription_duration if transcription_duration > 0 else 0
                        
                        self.logger.info(
                            f"Transcription complete - "
                            f"Model: {self.model_config['size']} on {self.model_config['device']}/{self.model_config['compute_type']}, "
                            f"Audio: {audio_duration:.2f}s ({file_size/1024/1024:.2f}MB), "
                            f"Process time: {transcription_duration:.2f}s, "
                            f"Segments: {segment_count}, "
                            f"Output: {len(transcript)} chars, "
                            f"Speed: {chars_per_second:.1f} chars/s, "
                            f"RTF: {rtf:.3f}x"
                        )
                        
                        if not self.keep_recordings:
                            try:
                                os.remove(filename)
                                self.logger.info(f"Deleted audio file: {filename}")
                            except Exception as e:
                                self.logger.warning(f"Failed to delete audio file {filename}: {e}")
                        else:
                            self.logger.info(f"Keeping audio file for debugging: {filename}")
                        
                        result = {
                            "status": "transcription_complete",
                            "transcript": transcript,
                            "language": info.language,
                            "language_probability": info.language_probability,
                            "metrics": {
                                "duration": round(transcription_duration, 3),
                                "audio_duration": round(audio_duration, 3),
                                "rtf": round(rtf, 3),
                                "model": self.model_config['size'],
                                "device": self.model_config['device'],
                                "compute_type": self.model_config['compute_type'],
                                "segments": segment_count,
                                "chars_per_second": round(chars_per_second, 1)
                            },
                            "timestamp": datetime.now().isoformat()
                        }
                        await websocket.send_json(result)
                        self.logger.debug(f"Sent transcription result with metrics")
                        
                        self.logger.info("Waiting for transcript streaming complete signal...")
                        self.transcript_streaming_complete.clear()
                        try:
                            await asyncio.wait_for(self.transcript_streaming_complete.wait(), timeout=3.0)
                            self.logger.info("Received streaming complete signal, proceeding with action plan")
                        except asyncio.TimeoutError:
                            self.logger.warning("Timeout waiting for transcript streaming complete signal, proceeding anyway")
                        
                        try:
                            action_plan = None
                            if self.preferences['generateActionPlan']:
                                try:
                                    action_plan = await self.planner.plan(transcript)
                                    if action_plan.get('status') == 'error' and self.preferences['showActionPlan']:
                                        await websocket.send_json({
                                            "status": "action_plan_error",
                                            "error": action_plan.get('answer'),
                                            "timestamp": datetime.now().isoformat()
                                        })
                                    if self.preferences['showActionPlan'] and action_plan.get('status') != 'fallback':
                                        await websocket.send_json({
                                            "status": "action_plan_complete",
                                            "action_plan": action_plan,
                                            "timestamp": datetime.now().isoformat()
                                        })
                                except Exception as e:
                                    self.logger.error(f"Action plan generation failed: {e}")
                                    action_plan = None

                            if self.preferences['executeActionPlan']:
                                self.logger.info("Executing browser automation...")
                                task = action_plan.get('answer', transcript) if action_plan else transcript
                                self.logger.info(f"Using task for browser automation: {task}")
                                
                                self.browser_agent = BrowserAgent(
                                    task=task,
                                    context=transcript
                                )
                                try:
                                    result = await self.browser_agent.execute()
                                    final_result = None
                                    if isinstance(result, dict) and 'result' in result and 'repr' in result['result']:
                                        repr_str = result['result']['repr']
                                        final_match = re.search(r"ActionResult\\(is_done=True,\\s*extracted_content='([^']+)'", repr_str)
                                        if final_match:
                                            final_result = final_match.group(1)
                                    
                                    browser_response = {
                                        "status": "browser_action_complete",
                                        "result": {
                                            "status": "success",
                                            "message": final_result or "Action completed successfully",
                                        },
                                        "timestamp": datetime.now().isoformat()
                                    }
                                    await websocket.send_json(browser_response)
                                    self.logger.info(f"Browser action completed: {final_result}")
                                except Exception as e:
                                    error_response = {
                                        "status": "browser_action_complete",
                                        "result": {
                                            "status": "error",
                                            "message": str(e)
                                        },
                                        "timestamp": datetime.now().isoformat()
                                    }
                                    await websocket.send_json(error_response)
                                    self.logger.error(f"Browser action failed: {e}", exc_info=True)

                        except Exception as e:
                            self.logger.error(f"Error in action planning/execution: {e}", exc_info=True)
                            await websocket.send_json({"status": "error", "message": str(e), "timestamp": datetime.now().isoformat()})
                    except Exception as e:
                        try:
                            if filename and os.path.exists(filename):
                                os.remove(filename)
                                self.logger.info(f"Deleted audio file after error: {filename}")
                        except Exception as del_e:
                            self.logger.warning(f"Failed to delete audio file {filename} after error: {del_e}")
                        raise e
                except Exception as e:
                    self.logger.error(f"Error in stop command handling: {e}", exc_info=True)
                    error_msg = str(e)
                    await websocket.send_json({"status": "error", "error": error_msg, "timestamp": datetime.now().isoformat()})
            elif command == 'browser_action':
                try:
                    task = message.get('task')
                    context = message.get('context', '')
                    if not task:
                        raise ValueError("No task provided for browser automation")
                    self.browser_agent = BrowserAgent(task=task, context=context)
                    result = await self.browser_agent.execute()
                    browser_response = {
                        "status": "browser_action_complete",
                        "result": {"status": "success", "action": "browser_automation", "message": str(result) if result else "Action completed successfully", "details": result if isinstance(result, dict) else None},
                        "timestamp": datetime.now().isoformat()
                    }
                    await websocket.send_json(browser_response)
                    self.logger.info(f"Browser action completed: {result}")
                except Exception as e:
                    error_response = {
                        "status": "browser_action_complete",
                        "result": {"status": "error", "action": "browser_automation", "message": f"Browser automation failed: {str(e)}", "error": str(e)},
                        "timestamp": datetime.now().isoformat()
                    }
                    await websocket.send_json(error_response)
                    self.logger.error(f"Browser action failed: {e}", exc_info=True)
            else:
                self.logger.warning(f"Unknown command: {command}")
                await websocket.send_json({"status": "error", "message": f"Unknown command: {command}", "timestamp": datetime.now().isoformat()})
        except Exception as e:
            self.logger.error(f"WebSocket message handling error: {e}", exc_info=True)
            try:
                await websocket.send_json({"status": "error", "message": str(e), "timestamp": datetime.now().isoformat()})
            except: # Handle cases where websocket is already closed
                self.logger.error("Failed to send error message to already closed client", exc_info=True)

    async def send_browser_step(self, websocket: WebSocket, step: str):
        """Send individual browser automation steps as they occur."""
        try:
            # Clean up the step text
            clean_step = step.replace('≡ƒöì', '').replace('≡ƒöù', '').replace('≡ƒû▒∩╕Å', '').strip()
            
            await websocket.send_json({
                "status": "browser_action_step",
                "step": clean_step,
                "timestamp": datetime.now().isoformat()
            })
            self.logger.debug(f"Browser step: {clean_step}")
        except Exception as e:
            self.logger.error(f"Failed to send browser step: {e}")

if __name__ == "__main__":
    main() 