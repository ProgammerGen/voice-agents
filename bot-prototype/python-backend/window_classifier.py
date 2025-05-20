# Development commit 0
import logging
import subprocess
from typing import Dict, Optional

logger = logging.getLogger(__name__)

# Window classification taxonomy
WINDOW_TYPES = {
    "TERMINAL": {
        "classes": ["mintty", "ConsoleWindowClass", "VirtualConsoleClass", "WindowsTerminal"],
        "subtypes": {
            "GIT_BASH": {"class": "mintty", "title_patterns": ["MINGW", "Git"]},
            "CMD": {"class": "ConsoleWindowClass", "title_patterns": ["Command Prompt", "cmd.exe"]},
            "POWERSHELL": {"class": "ConsoleWindowClass", "title_patterns": ["PowerShell", "pwsh"]},
            "WSL": {"class": "ConsoleWindowClass", "title_patterns": ["WSL", "Ubuntu", "Debian"]}
        }
    },
    "CODE_EDITOR": {
        "classes": ["Chrome_WidgetWin_1", "Electron_WidgetWin_1"],
        "subtypes": {
            "VSCODE": {"title_patterns": ["Visual Studio Code", " - Visual Studio Code"]},
            "CURSOR": {"title_patterns": ["Cursor"]},
            "SUBLIME": {"class": "PX_WINDOW_CLASS"},
            "NOTEPAD++": {"class": "Notepad++"}
        }
    },
    "BROWSER": {
        "classes": ["Chrome_WidgetWin_1", "MozillaWindowClass"],
        "subtypes": {
            "CHROME": {"title_patterns": [" - Google Chrome"]},
            "FIREFOX": {"class": "MozillaWindowClass"},
            "EDGE": {"title_patterns": [" - Microsoft Edge"]}
        }
    },
    "OFFICE": {
        "classes": ["OpusApp", "XLMAIN", "PPTFrameClass"],
        "subtypes": {
            "WORD": {"class": "OpusApp"},
            "EXCEL": {"class": "XLMAIN"},
            "POWERPOINT": {"class": "PPTFrameClass"}
        }
    }
}

def get_process_exe(pid: int) -> Optional[str]:
    """Get the executable name for a given process ID using tasklist"""
    try:
        # Run tasklist with filter for specific PID
        cmd = f'tasklist /FI "PID eq {pid}" /FO CSV /NH'
        result = subprocess.run(cmd, capture_output=True, text=True, shell=True)
        
        if result.returncode != 0:
            logger.warning(f"tasklist command failed for PID {pid}: {result.stderr}")
            return None
            
        # Parse the CSV output
        # Format is: "Image Name","PID","Session Name","Session#","Mem Usage"
        output = result.stdout.strip()
        if not output:
            logger.warning(f"No process found for PID {pid}")
            return None
            
        # Extract image name from CSV format (remove quotes)
        image_name = output.split(',')[0].strip('"')
        logger.debug(f"Found process name for PID {pid}: {image_name}")
        return image_name
        
    except Exception as e:
        logger.warning(f"Error getting process name for PID {pid}: {e}")
        return None

def classify_window(window_info: Dict) -> Dict:
    """
    Classify window based on the process executable
    Returns: {
        "category": "Application category",
        "app_name": "Actual executable name",
        "details": {
            "exe_name": "Process image name",
            "process_id": pid,
            "thread_id": tid,
            "handle": handle
        }
    }
    """
    if not window_info or not window_info.get('success'):
        logger.warning("Invalid window info received")
        return {
            "category": "UNKNOWN",
            "app_name": None,
            "details": window_info or {}
        }

    pid = window_info.get('processId')
    if not pid:
        logger.warning("No process ID in window info")
        return {
            "category": "UNKNOWN",
            "app_name": None,
            "details": window_info
        }

    exe_name = get_process_exe(pid)
    if not exe_name:
        return {
            "category": "UNKNOWN",
            "app_name": None,
            "details": {**window_info, "exe_name": None}
        }

    # Convert to lowercase for comparison
    exe_name = exe_name.lower()
    logger.info(f"Found executable: {exe_name}")

    # Classify based on executable name
    category = "UNKNOWN"
    if exe_name in ['cmd.exe', 'powershell.exe', 'pwsh.exe', 'wsl.exe', 'bash.exe', 'mintty.exe']:
        category = "TERMINAL"
    elif exe_name in ['code.exe', 'cursor.exe', 'sublime_text.exe', 'notepad++.exe']:
        category = "CODE_EDITOR"
    elif exe_name in ['chrome.exe', 'firefox.exe', 'msedge.exe', 'brave.exe']:
        category = "BROWSER"
    elif exe_name in ['winword.exe', 'excel.exe', 'powerpnt.exe']:
        category = "OFFICE"
    elif exe_name in ['explorer.exe']:
        category = "SYSTEM"

    details = {
        "exe_name": exe_name,
        "process_id": pid,
        "thread_id": window_info.get('threadId'),
        "handle": window_info.get('windowHandle')
    }

    logger.info(f"Classified process {pid} ({exe_name}) as {category}")
    return {
        "category": category,
        "app_name": exe_name,
        "details": details
    } 