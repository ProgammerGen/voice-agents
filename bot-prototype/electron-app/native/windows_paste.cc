#include <napi.h>
#include <windows.h>
#include <vector>
#include <chrono>
#include <thread>
#include <sstream>
#include <fstream>
#include <ctime>

// Global log file stream
static std::ofstream logFile;

// Helper function to get timestamp
std::string GetTimestamp() {
    auto now = std::chrono::system_clock::now();
    auto time = std::chrono::system_clock::to_time_t(now);
    char buffer[26];
    ctime_s(buffer, sizeof(buffer), &time);
    std::string timestamp(buffer);
    timestamp = timestamp.substr(0, timestamp.length() - 1); // Remove newline
    return timestamp;
}

// Helper function for logging
void LogToFile(const std::string& message) {
    if (!logFile.is_open()) {
        logFile.open("windows_paste.log", std::ios::app);
    }
    logFile << "[" << GetTimestamp() << "] " << message << std::endl;
    logFile.flush();
}

// Helper function to get window info for logging
std::string GetWindowInfo(HWND hwnd) {
    if (!hwnd) return "NULL";
    char className[256] = {0};
    char windowText[256] = {0};
    GetClassNameA(hwnd, className, sizeof(className));
    GetWindowTextA(hwnd, windowText, sizeof(windowText));
    DWORD processId = 0;
    GetWindowThreadProcessId(hwnd, &processId);
    
    std::stringstream ss;
    ss << "HWND: " << hwnd << ", Class: " << className << ", Title: " << windowText << ", PID: " << processId;
    return ss.str();
}

struct WindowState {
    HWND window;
    DWORD threadId;
    bool wasActive;
};

// Global state
static WindowState previousState = { NULL, 0, false };

// Helper function to safely attach to a window's thread
bool SafeAttachThreadInput(DWORD currentThread, DWORD targetThread, BOOL attach) {
    if (!currentThread || !targetThread || currentThread == targetThread) return true;
    bool result = AttachThreadInput(currentThread, targetThread, attach);
    
    std::stringstream ss;
    if (attach) {
        ss << "[Thread Attach] Current: " << currentThread << ", Target: " << targetThread << ", Success: " << result;
    } else {
        ss << "[Thread Detach] Current: " << currentThread << ", Target: " << targetThread << ", Success: " << result;
    }
    LogToFile(ss.str());
    
    return result;
}

// Helper function to check if a window belongs to our process
bool IsOurWindow(HWND hwnd) {
    DWORD processId;
    GetWindowThreadProcessId(hwnd, &processId);
    DWORD ourProcessId = GetCurrentProcessId();
    bool result = (processId == ourProcessId);
    
    std::stringstream ss;
    ss << "[Window Check] Window PID: " << processId << ", Our PID: " << ourProcessId << ", IsOurs: " << result;
    LogToFile(ss.str());
    return result;
}

// Add this helper function for CMD window handling
bool IsConsoleWindow(HWND hwnd) {
    if (!hwnd) return false;
    char className[256] = {0};
    GetClassNameA(hwnd, className, sizeof(className));
    return strcmp(className, "ConsoleWindowClass") == 0;
}

// Add this helper function for focus verification
bool VerifyWindowFocus(HWND targetWindow, const char* operation) {
    if (!targetWindow || !IsWindow(targetWindow)) {
        LogToFile(std::string(operation) + " - Invalid window handle");
        return false;
    }

    HWND focusedWindow = GetForegroundWindow();
    bool hasFocus = (focusedWindow == targetWindow);
    
    std::stringstream ss;
    ss << operation << " - Focus check: "
       << "Target=" << GetWindowInfo(targetWindow) 
       << ", Current=" << GetWindowInfo(focusedWindow)
       << ", HasFocus=" << hasFocus;
    LogToFile(ss.str());
    
    return hasFocus;
}

Napi::Value StoreWindowState(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    
    // Get the currently active window
    HWND activeWnd = GetForegroundWindow();
    LogToFile("[Store State] Initial Active Window: " + GetWindowInfo(activeWnd));
    
    if (!activeWnd || IsOurWindow(activeWnd)) {
        LogToFile("[Store State] Failed - Invalid window or our window");
        return Napi::Object::New(env);  // Return empty object if no valid window
    }

    // Special handling for CMD windows
    bool isConsole = IsConsoleWindow(activeWnd);
    if (isConsole) {
        LogToFile("[Store State] CMD window detected - using special focus handling");
        
        // Additional focus attempt for CMD
        SetForegroundWindow(activeWnd);
        std::this_thread::sleep_for(std::chrono::milliseconds(50));
        
        // Verify focus was obtained
        if (!VerifyWindowFocus(activeWnd, "[Store State] CMD Focus")) {
            LogToFile("[Store State] Failed to properly focus CMD window");
            return Napi::Object::New(env);
        }
    }

    // Store the window state
    previousState.window = activeWnd;
    previousState.threadId = GetWindowThreadProcessId(activeWnd, NULL);
    previousState.wasActive = true;  // We've verified focus
    
    // Get window information
    char className[256] = {0};
    char windowText[256] = {0};
    GetClassNameA(activeWnd, className, sizeof(className));
    GetWindowTextA(activeWnd, windowText, sizeof(windowText));
    DWORD processId = 0;
    GetWindowThreadProcessId(activeWnd, &processId);
    
    // Create return object with window information
    Napi::Object result = Napi::Object::New(env);
    result.Set("success", Napi::Boolean::New(env, true));
    result.Set("windowTitle", Napi::String::New(env, windowText));
    result.Set("windowClass", Napi::String::New(env, className));
    result.Set("processId", Napi::Number::New(env, (double)processId));
    result.Set("threadId", Napi::Number::New(env, (double)previousState.threadId));
    result.Set("windowHandle", Napi::String::New(env, std::to_string((uint64_t)activeWnd)));
    result.Set("isConsole", Napi::Boolean::New(env, isConsole));
    
    std::stringstream ss;
    ss << "[Store State] Stored - ThreadId: " << previousState.threadId 
       << ", WasActive: " << previousState.wasActive
       << ", IsConsole: " << isConsole;
    LogToFile(ss.str());
    
    return result;
}

Napi::Value SimulatePaste(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    
    HWND currentForeground = GetForegroundWindow();
    LogToFile("[Paste Start] Current Foreground: " + GetWindowInfo(currentForeground));
    LogToFile("[Paste Start] Target Window: " + GetWindowInfo(previousState.window));
    
    if (!previousState.window || !IsWindow(previousState.window) || IsOurWindow(previousState.window)) {
        LogToFile("[Paste] Failed - Invalid target window state");
        return Napi::Boolean::New(env, false);
    }

    bool success = false;
    bool isConsole = IsConsoleWindow(previousState.window);
    
    // Special handling for CMD windows
    if (isConsole) {
        LogToFile("[Paste] Using special CMD window handling");
        
        // For CMD windows, we'll use SendInput directly without thread attachment
        SetForegroundWindow(previousState.window);
        std::this_thread::sleep_for(std::chrono::milliseconds(20));  // Reduced from 50ms
        
        if (!VerifyWindowFocus(previousState.window, "[Paste] CMD Focus")) {
            LogToFile("[Paste] Failed to properly focus CMD window");
            return Napi::Boolean::New(env, false);
        }

        // For CMD, we'll try Shift+Insert first as it's more reliable
        std::vector<std::pair<WORD, bool>> pasteMethods = {
            {VK_SHIFT, false},    // Shift+Insert
            {VK_CONTROL, true}    // Ctrl+V (fallback)
        };

        for (const auto& method : pasteMethods) {
            if (success) break;

            LogToFile("[Paste] Trying method: " + std::string(method.second ? "Ctrl+V" : "Shift+Insert"));
            
            // Create input events
            std::vector<INPUT> inputs;
            inputs.reserve(4);

            // Press modifier key (Ctrl or Shift)
            INPUT modDown = {0};
            modDown.type = INPUT_KEYBOARD;
            modDown.ki.wVk = method.first;
            inputs.push_back(modDown);

            // Small delay between key presses
            std::this_thread::sleep_for(std::chrono::milliseconds(20));  // Reduced from 50ms

            // Press main key (V or Insert)
            INPUT keyDown = {0};
            keyDown.type = INPUT_KEYBOARD;
            keyDown.ki.wVk = method.second ? 'V' : VK_INSERT;
            inputs.push_back(keyDown);

            // Release main key
            INPUT keyUp = keyDown;
            keyUp.ki.dwFlags = KEYEVENTF_KEYUP;
            inputs.push_back(keyUp);

            // Release modifier key
            INPUT modUp = modDown;
            modUp.ki.dwFlags = KEYEVENTF_KEYUP;
            inputs.push_back(modUp);

            // Send input events
            UINT sent = SendInput(static_cast<UINT>(inputs.size()), inputs.data(), sizeof(INPUT));
            
            std::stringstream ss;
            ss << "[Paste] SendInput result: " << sent << "/" << inputs.size();
            LogToFile(ss.str());

            if (sent == inputs.size()) {
                // Wait for CMD to process the input
                std::this_thread::sleep_for(std::chrono::milliseconds(50));  // Reduced from 200ms
                success = true;
                LogToFile("[Paste] Method succeeded");
                break;
            }

            // Small delay before trying next method
            if (!success) {
                LogToFile("[Paste] Method failed, waiting before next attempt");
                std::this_thread::sleep_for(std::chrono::milliseconds(50));  // Reduced from 100ms
            }
        }
    } else {
        // Non-CMD window handling (existing code)
        DWORD currentThreadId = GetCurrentThreadId();
        
        // Temporarily attach to the target window's thread
        if (SafeAttachThreadInput(currentThreadId, previousState.threadId, TRUE)) {
            // Try to ensure the window can receive input
            if (!IsWindowEnabled(previousState.window)) {
                LogToFile("[Paste] Target window is not enabled");
                SafeAttachThreadInput(currentThreadId, previousState.threadId, FALSE);
                return Napi::Boolean::New(env, false);
            }

            // Set focus to target window
            LogToFile("[Paste] Setting focus to target window");
            SetForegroundWindow(previousState.window);
            SetFocus(previousState.window);
            
            // Wait for focus to take effect
            std::this_thread::sleep_for(std::chrono::milliseconds(100));
            
            // Verify focus
            HWND focusedWindow = GetForegroundWindow();
            LogToFile("[Paste] Current focused window after SetForegroundWindow: " + GetWindowInfo(focusedWindow));
            
            if (focusedWindow != previousState.window) {
                LogToFile("[Paste] Failed to set focus to target window");
                SafeAttachThreadInput(currentThreadId, previousState.threadId, FALSE);
                return Napi::Boolean::New(env, false);
            }

            // First try WM_PASTE
            LogToFile("[Paste] Sending WM_PASTE to window");
            LRESULT pasteResult = SendMessage(previousState.window, WM_PASTE, 0, 0);
            LogToFile("[Paste] WM_PASTE result: " + std::to_string(pasteResult));
            
            // Wait to see if paste worked
            std::this_thread::sleep_for(std::chrono::milliseconds(100));
            
            if (pasteResult) {
                success = true;
                LogToFile("[Paste] WM_PASTE succeeded");
            } else {
                // Alternative paste methods if WM_PASTE doesn't work
                std::vector<std::pair<WORD, bool>> pasteMethods = {
                    {VK_CONTROL, true},  // Ctrl+V
                    {VK_SHIFT, false}    // Shift+Insert
                };

                for (const auto& method : pasteMethods) {
                    if (success) break;

                    LogToFile("[Paste] Trying method: " + std::string(method.second ? "Ctrl+V" : "Shift+Insert"));
                    
                    // Verify focus again before sending keys
                    focusedWindow = GetForegroundWindow();
                    if (focusedWindow != previousState.window) {
                        LogToFile("[Paste] Lost focus before sending keys, retrying focus");
                        SetForegroundWindow(previousState.window);
                        SetFocus(previousState.window);
                        std::this_thread::sleep_for(std::chrono::milliseconds(100));
                    }
                    
                    // Create input events
                    std::vector<INPUT> inputs;
                    inputs.reserve(4);

                    // Press modifier key (Ctrl or Shift)
                    INPUT modDown = {0};
                    modDown.type = INPUT_KEYBOARD;
                    modDown.ki.wVk = method.first;
                    inputs.push_back(modDown);

                    // Small delay between key presses
                    std::this_thread::sleep_for(std::chrono::milliseconds(30));

                    // Press main key (V or Insert)
                    INPUT keyDown = {0};
                    keyDown.type = INPUT_KEYBOARD;
                    keyDown.ki.wVk = method.second ? 'V' : VK_INSERT;
                    inputs.push_back(keyDown);

                    // Release main key
                    INPUT keyUp = keyDown;
                    keyUp.ki.dwFlags = KEYEVENTF_KEYUP;
                    inputs.push_back(keyUp);

                    // Release modifier key
                    INPUT modUp = modDown;
                    modUp.ki.dwFlags = KEYEVENTF_KEYUP;
                    inputs.push_back(modUp);

                    // Send input events
                    UINT sent = SendInput(static_cast<UINT>(inputs.size()), inputs.data(), sizeof(INPUT));
                    
                    std::stringstream ss;
                    ss << "[Paste] SendInput result: " << sent << "/" << inputs.size();
                    LogToFile(ss.str());

                    if (sent == inputs.size()) {
                        // Wait to see if paste worked
                        std::this_thread::sleep_for(std::chrono::milliseconds(100));
                        success = true;
                        LogToFile("[Paste] Method succeeded");
                        break;
                    }

                    // Small delay before trying next method
                    if (!success) {
                        LogToFile("[Paste] Method failed, waiting before next attempt");
                        std::this_thread::sleep_for(std::chrono::milliseconds(100));
                    }
                }
            }

            // Detach from the thread
            SafeAttachThreadInput(currentThreadId, previousState.threadId, FALSE);
        }
    }

    // Log final window state
    HWND finalForeground = GetForegroundWindow();
    LogToFile("[Paste End] Final Foreground: " + GetWindowInfo(finalForeground));
    LogToFile("[Paste End] Success: " + std::to_string(success));

    return Napi::Boolean::New(env, success);
}

// Add Enter key simulation function
Napi::Value SimulateEnterPress(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    
    LogToFile("[Enter] Simulating Enter key press");
    
    // Create input events for Enter key
    std::vector<INPUT> inputs;
    inputs.reserve(2);

    // Press Enter
    INPUT keyDown = {0};
    keyDown.type = INPUT_KEYBOARD;
    keyDown.ki.wVk = VK_RETURN;
    inputs.push_back(keyDown);

    // Release Enter
    INPUT keyUp = keyDown;
    keyUp.ki.dwFlags = KEYEVENTF_KEYUP;
    inputs.push_back(keyUp);

    // Send input events
    UINT sent = SendInput(static_cast<UINT>(inputs.size()), inputs.data(), sizeof(INPUT));
    
    std::stringstream ss;
    ss << "[Enter] SendInput result: " << sent << "/" << inputs.size();
    LogToFile(ss.str());

    bool success = (sent == inputs.size());
    LogToFile("[Enter] Success: " + std::to_string(success));

    return Napi::Boolean::New(env, success);
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
    // Open log file when module is initialized
    if (!logFile.is_open()) {
        logFile.open("windows_paste.log", std::ios::app);
        LogToFile("=== Module Initialized ===");
    }
    
    exports.Set("simulatePaste", Napi::Function::New(env, SimulatePaste));
    exports.Set("storeWindowState", Napi::Function::New(env, StoreWindowState));
    exports.Set("simulateEnterPress", Napi::Function::New(env, SimulateEnterPress));
    return exports;
}

NODE_API_MODULE(windows_paste, Init) 