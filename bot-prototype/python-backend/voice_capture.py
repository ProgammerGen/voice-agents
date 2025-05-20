# Development commit 0
import sounddevice as sd
import numpy as np
import wave
from datetime import datetime
import logging
import os
import platform
import time

logger = logging.getLogger(__name__)

class VoiceRecorder:
    def __init__(self):
        self.recording = False
        self.frames = []
        self.sample_rate = 16000  # Lower sample rate (was 44100)
        self.channels = 1
        self.dtype = np.int16
        self.stream = None
        self.selected_device = None
        
        # Verify audio permissions via platform-specific checks
        self._check_audio_permissions()
        
        # Log available audio devices
        self._log_audio_devices()
        
        # Try to find and validate a working input device
        self._find_working_device()

    def _check_audio_permissions(self):
        """Check if we have audio permissions based on platform"""
        system = platform.system()
        logger.info(f"Running on {system} platform")
        
        if system == "Darwin":  # macOS
            # On macOS, we can only know if permissions are granted when we try to use the mic
            logger.info("On macOS, microphone permissions will be checked when recording starts")
        elif system == "Windows":
            # Windows doesn't have the same permission system as macOS
            logger.info("On Windows, explicit microphone permissions aren't required")
        else:
            logger.info(f"On {system}, microphone permissions vary by distribution")

    def _log_audio_devices(self):
        """Log all available audio devices with detailed info"""
        try:
            devices = sd.query_devices()
            logger.info(f"Found {len(devices)} audio devices:")
            for i, device in enumerate(devices):
                hostapi = sd.query_hostapis(device['hostapi'])['name']
                status = "DEFAULT" if device.get('default_input', False) else ""
                logger.info(f"  {i}: {device['name']} ({hostapi}) - in: {device['max_input_channels']}, out: {device['max_output_channels']} {status}")
            
            # Try to find default input device
            try:
                default_device = sd.query_devices(kind='input')
                logger.info(f"Default input device: {default_device['name']} (ID: {default_device['index']})")
            except Exception as e:
                logger.error(f"Error querying default input device: {e}")
        except Exception as e:
            logger.error(f"Error listing audio devices: {e}")

    def _find_working_device(self):
        """Try to find a working input device"""
        try:
            # First try the system default
            try:
                default_device = sd.query_devices(kind='input')
                if default_device['max_input_channels'] > 0:
                    self.selected_device = default_device['index']
                    logger.info(f"Using default input device: {default_device['name']} (ID: {self.selected_device})")
                    return
            except Exception as e:
                logger.warning(f"Could not use default input device: {e}")
            
            # If default fails, try each device with input channels
            devices = sd.query_devices()
            for i, device in enumerate(devices):
                if device['max_input_channels'] > 0:
                    try:
                        # Test if device can be opened
                        logger.info(f"Testing device {i}: {device['name']}")
                        test_stream = sd.InputStream(
                            channels=self.channels,
                            samplerate=self.sample_rate,
                            device=i,
                            dtype=self.dtype,
                            blocksize=1024,
                            callback=lambda *args: None
                        )
                        test_stream.start()
                        time.sleep(0.1)  # Brief test
                        test_stream.stop()
                        test_stream.close()
                        
                        self.selected_device = i
                        logger.info(f"Successfully found working input device: {device['name']} (ID: {i})")
                        return
                    except Exception as e:
                        logger.warning(f"Device {i} ({device['name']}) failed: {e}")
            
            logger.error("Could not find any working input devices")
        except Exception as e:
            logger.error(f"Error finding working device: {e}")

    def audio_callback(self, indata, frames, time, status):
        if status:
            logger.error(f'Audio callback error: {status}')
            return
        
        if self.recording:
            if np.any(indata):  # Check if we're getting audio data
                self.frames.append(indata.copy())
                # Only log every 50th chunk to reduce noise
                if len(self.frames) % 50 == 0:
                    rms = np.sqrt(np.mean(np.square(indata.astype(np.float32))))
                    logger.debug(f"Recording in progress... ({len(self.frames)} chunks, signal RMS: {rms:.4f})")
            else:
                logger.warning("Received empty audio buffer")

    def start_recording(self):
        logger.info("Starting recording...")
        self.recording = True
        self.frames = []
        
        if self.stream is not None:
            # Make sure any previous stream is closed
            try:
                self.stream.stop()
                self.stream.close()
                logger.info("Closed previous stream")
            except Exception as e:
                logger.warning(f"Error closing previous stream: {e}")
        
        try:
            # If we have a selected device, use it
            device_info = None
            if self.selected_device is not None:
                try:
                    device_info = sd.query_devices(self.selected_device)
                    logger.info(f"Using selected input device: {device_info['name']} (ID: {self.selected_device})")
                except Exception as e:
                    logger.error(f"Error accessing selected device {self.selected_device}: {e}")
                    self.selected_device = None  # Reset and try default
            
            if device_info is None:
                # Fall back to default
                try:
                    device_info = sd.query_devices(kind='input')
                    logger.info(f"Using default input device: {device_info['name']}")
                except Exception as e:
                    logger.error(f"Error accessing default device: {e}")
                    raise
            
            # If device reports a default sample rate, use it
            device_sample_rate = device_info.get('default_samplerate')
            if device_sample_rate:
                actual_sample_rate = int(device_sample_rate)
                if actual_sample_rate != self.sample_rate:
                    logger.info(f"Using device's preferred sample rate: {actual_sample_rate}Hz (was {self.sample_rate}Hz)")
                    self.sample_rate = actual_sample_rate
            
            logger.info(f"Creating input stream with device: {self.selected_device}, sample rate: {self.sample_rate}Hz")
            self.stream = sd.InputStream(
                channels=self.channels,
                samplerate=self.sample_rate,
                dtype=self.dtype,
                device=self.selected_device,
                blocksize=4096,  # Increased buffer size
                callback=self.audio_callback
            )
            self.stream.start()
            logger.info("Recording stream started successfully")
        except Exception as e:
            logger.error(f"Error starting recording: {e}", exc_info=True)
            self.recording = False  # Reset recording flag
            raise

    def stop_recording(self):
        logger.info("Stopping recording...")
        self.recording = False
        
        if hasattr(self, 'stream') and self.stream:
            try:
                self.stream.stop()
                self.stream.close()
                logger.info("Recording stream stopped and closed")
            except Exception as e:
                logger.error(f"Error stopping stream: {e}")
        
        if not self.frames:
            logger.warning("No audio data recorded! Check microphone permissions and connection.")
            return None
            
        # Generate filename
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        filename = f"recording_{timestamp}.wav"
        
        try:
            # Convert to numpy array
            audio_data = np.concatenate(self.frames, axis=0)
            
            # Check audio quality
            rms = np.sqrt(np.mean(np.square(audio_data.astype(np.float32))))
            logger.info(f"Audio signal strength (RMS): {rms:.6f}")
            if rms < 0.001:
                logger.warning("Very low audio signal detected - check microphone")
            
            # Create recordings in a reliable location - user's home directory or app data folder
            recordings_dir = os.path.join(os.path.expanduser("~"), ".eva", "recordings")
            os.makedirs(recordings_dir, exist_ok=True)
            filepath = os.path.join(recordings_dir, filename)
            
            # Save as WAV file
            with wave.open(filepath, 'wb') as wf:
                wf.setnchannels(self.channels)
                wf.setsampwidth(2)  # 16-bit audio
                wf.setframerate(self.sample_rate)
                wf.writeframes(audio_data.tobytes())
            
            logger.info(f"Saved recording to {filepath}")
            logger.debug(f"Audio stats - Samples: {len(audio_data)}, Duration: {len(audio_data)/self.sample_rate:.2f}s")
            return filepath
            
        except Exception as e:
            logger.error(f"Error saving recording: {e}", exc_info=True)
            raise

    def __del__(self):
        try:
            if hasattr(self, 'stream') and self.stream:
                self.stream.stop()
                self.stream.close()
        except Exception as e:
            logger.error(f"Error cleaning up audio stream: {e}")

if __name__ == "__main__":
    # Set up logging for standalone testing
    logging.basicConfig(level=logging.DEBUG)
    
    recorder = VoiceRecorder()
    
    # Simple command interface for testing
    print("Audio recorder ready. Type 'start' to begin recording, 'stop' to end, or 'exit' to quit.")
    print("Audio device selected:", recorder.selected_device)
    
    while True:
        command = input().strip()
        if command == "start":
            recorder.start_recording()
            print("Recording started")
        elif command == "stop":
            filename = recorder.stop_recording()
            print(f"Recording stopped and saved to: {filename}")
        elif command == "exit":
            break 