#include "window.h"
#include <windowsx.h>
#include <cstdlib>
#include <future>
#include <iterator>
#include <mutex>
#include <thread>
#include <vector>

#pragma comment(lib, "user32.lib")
#pragma comment(lib, "gdi32.lib")

namespace {
constexpr wchar_t windowClass[] = L"Gelatin.UltraWater.Player";
constexpr UINT changeTitle = WM_APP + 1, shutdownWindow = WM_APP + 2;
constexpr UINT finishLoading = WM_APP + 3;
constexpr UINT sceneId = 100, waterId = 200, tourId = 300, pilotId = 301;
constexpr UINT hudId = 302, fullscreenId = 303, exitId = 304;
// Match releaseScenes in src/scene/showcaseTour.js and WATER_PRESETS in src/main.js.
constexpr const char* scenes[] = {
    "Beach walk", "Breakers", "Lagoon", "Underwater", "River", "Waterfall", "Headwaters",
    "Aerial", "Jet ski chase", "Surf run", "Pier dive", "Flotsam", "Surf rock", "Open ocean", "Golden hour"
};
constexpr const char* colours[] = {
    "reef", "clear", "tropical", "jade", "toxic green", "purple", "rust orange", "murky brown"
};

// Modal sizing and popup menus run on the UI thread. Only the calling JS
// thread touches N-API, including while draining input from a hidden window.
HWND player = nullptr;
bool waitingForFrame = false;
std::thread ui;
struct Event {
    UINT msg;
    WPARAM w;
    LPARAM l;
    int dx, dy;
    bool shift, ctrl, alt;
};
std::mutex lock;
std::vector<Event> pending, batch;
std::string caption;
bool titlePending = false;

void enqueue(UINT msg, WPARAM w = 0, LPARAM l = 0, int dx = 0, int dy = 0) {
    Event e{msg, w, l, dx, dy, GetKeyState(VK_SHIFT) < 0,
            GetKeyState(VK_CONTROL) < 0, GetKeyState(VK_MENU) < 0};
    std::lock_guard<std::mutex> guard(lock);
    if (!pending.empty() && pending.back().msg == msg) {
        auto& last = pending.back();
        if (msg == WM_SIZE) { last = e; return; }
        if (msg == WM_MOUSEMOVE && w == last.w) {
            e.dx += last.dx;
            e.dy += last.dy;
            last = e;
            return;
        }
    }
    pending.push_back(e);
}

std::wstring wide(const std::string& text) {
    const int n = MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, nullptr, 0);
    std::wstring result(n, L'\0');
    if (n) MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, result.data(), n);
    return result;
}

// Only the Win32 thread reads or writes this state.
struct WindowState {
    WINDOWPLACEMENT saved{sizeof(WINDOWPLACEMENT)};
    POINT mouse{};
    bool fullscreen = false, closing = false, hasMouse = false;
    unsigned buttons = 0;
    bool loading = false;
    UINT dpi = 96;
    int percent = 0;
    std::wstring stage = L"Starting graphics\u2026";
};
thread_local WindowState state;

// Draw only the small central panel offscreen, even on a 4K monitor.
void paintLoading(HWND hwnd, HDC dc) {
    RECT r{};
    GetClientRect(hwnd, &r);
    const int width = r.right, height = r.bottom;
    if (width <= 0 || height <= 0) return;
    const double scale = std::min({state.dpi / 96.0, width / 420.0, height / 165.0});
    auto px = [scale](int n) { return std::max(1, int(n * scale + 0.5)); };
    const int w = px(390), h = px(144), x = (width - w) / 2, y = (height - h) / 2;
    constexpr COLORREF night = RGB(7, 21, 28), aqua = RGB(100, 229, 214);
    auto fill = [](HDC dst, RECT rect, COLORREF colour) {
        SetDCBrushColor(dst, colour);
        FillRect(dst, &rect, static_cast<HBRUSH>(GetStockObject(DC_BRUSH)));
    };
    HDC panel = CreateCompatibleDC(dc);
    HBITMAP image = CreateCompatibleBitmap(dc, w, h);
    if (panel && image) {
        auto old = SelectObject(panel, image);
        fill(panel, {0, 0, w, h}, night);
        SetBkMode(panel, TRANSPARENT);
        auto line = [&](const wchar_t* text, RECT box, int size, int weight, COLORREF colour, UINT align) {
            HFONT font = CreateFontW(-px(size), 0, 0, 0, weight, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, L"Segoe UI");
            auto previous = SelectObject(panel, font);
            SetTextColor(panel, colour);
            DrawTextW(panel, text, -1, &box, align | DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX | DT_END_ELLIPSIS);
            SelectObject(panel, previous);
            DeleteObject(font);
        };
        line(L"Ultra Water", {0, 0, w, px(62)}, 40, FW_SEMIBOLD, RGB(240, 251, 252), DT_CENTER);
        line(state.stage.c_str(), {0, px(78), w - px(56), px(110)}, 15, FW_NORMAL, RGB(192, 216, 222), DT_LEFT);
        const auto pct = std::to_wstring(state.percent) + L"%";
        line(pct.c_str(), {0, px(78), w, px(110)}, 15, FW_SEMIBOLD, aqua, DT_RIGHT);
        fill(panel, {0, px(118), w, px(122)}, RGB(33, 59, 69));
        fill(panel, {0, px(118), MulDiv(w, state.percent, 100), px(122)}, aqua);
        BitBlt(dc, x, y, w, h, panel, 0, 0, SRCCOPY);
        SelectObject(panel, old);
        ExcludeClipRect(dc, x, y, x + w, y + h);
    }
    if (image) DeleteObject(image);
    if (panel) DeleteDC(panel);
    fill(dc, r, night);
}

void updateLoading(HWND hwnd, const std::string& text) {
    // player.cjs sends "Ultra Water  |  48%  |  Generating ...".
    const auto first = text.find('|'), last = text.find_last_of('|');
    if (first == last) return;
    const auto label = text.find_first_not_of(' ', last + 1);
    if (label == std::string::npos) return;
    state.percent = std::clamp(std::atoi(text.c_str() + first + 1), 0, 100);
    state.stage = wide(text.substr(label));
    InvalidateRect(hwnd, nullptr, FALSE);
}

void fitMonitor(HWND hwnd) {
    MONITORINFO m{sizeof(MONITORINFO)};
    if (!GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &m)) return;
    const RECT& r = m.rcMonitor;
    SetWindowPos(hwnd, HWND_TOP, r.left, r.top, r.right - r.left, r.bottom - r.top,
                 SWP_FRAMECHANGED | SWP_NOOWNERZORDER);
}

void fullscreen(HWND hwnd) {
    if (!state.fullscreen) {
        if (!GetWindowPlacement(hwnd, &state.saved)) return;
        if (IsZoomed(hwnd)) ShowWindow(hwnd, SW_RESTORE);
        state.fullscreen = true;
        SetWindowLongPtrW(hwnd, GWL_STYLE, WS_POPUP | WS_VISIBLE);
        fitMonitor(hwnd);
    } else {
        state.fullscreen = false;
        SetWindowLongPtrW(hwnd, GWL_STYLE, WS_OVERLAPPEDWINDOW | WS_VISIBLE);
        SetWindowPlacement(hwnd, &state.saved);
        SetWindowPos(hwnd, nullptr, 0, 0, 0, 0,
                     SWP_FRAMECHANGED | SWP_NOZORDER | SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
}

void contextMenu(HWND hwnd, POINT pos) {
    if (pos.x == -1 && pos.y == -1) {
        RECT r{};
        GetClientRect(hwnd, &r);
        pos = {r.right / 2, r.bottom / 2};
        ClientToScreen(hwnd, &pos);
    }
    HMENU menu = CreatePopupMenu(), water = CreatePopupMenu();
    if (!menu || !water) {
        if (menu) DestroyMenu(menu);
        if (water) DestroyMenu(water);
        return;
    }
    for (UINT i = 0; i < std::size(scenes); ++i)
        AppendMenuW(menu, MF_STRING, sceneId + i, wide(scenes[i]).c_str());
    for (UINT i = 0; i < std::size(colours); ++i) {
        std::string name = colours[i];
        name[0] -= 'a' - 'A';
        AppendMenuW(water, MF_STRING, waterId + i, wide(name + "\t" + std::to_string(i + 1)).c_str());
    }
    AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
    if (!AppendMenuW(menu, MF_POPUP, reinterpret_cast<UINT_PTR>(water), L"Water colour\tC"))
        DestroyMenu(water);
    AppendMenuW(menu, MF_STRING, tourId, L"Play / stop tour\tT or Space");
    AppendMenuW(menu, MF_STRING, pilotId, L"Follow / release camera\tF");
    AppendMenuW(menu, MF_STRING, hudId, L"Toggle title stats\tH");
    AppendMenuW(menu, MF_STRING | (state.fullscreen ? MF_CHECKED : 0), fullscreenId, L"Fullscreen\tAlt+Enter");
    AppendMenuW(menu, MF_STRING, exitId, L"Exit\tEsc");
    const UINT id = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON,
                                   pos.x, pos.y, 0, hwnd, nullptr);
    DestroyMenu(menu);
    if (id == fullscreenId) fullscreen(hwnd);
    else if (id == exitId) PostMessageW(hwnd, WM_CLOSE, 0, 0);
    else if (id) enqueue(WM_COMMAND, id);
}

LRESULT CALLBACK windowProc(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
    switch (msg) {
    case WM_PAINT:
        if (state.loading) {
            PAINTSTRUCT ps{};
            HDC dc = BeginPaint(hwnd, &ps);
            if (dc && state.loading) paintLoading(hwnd, dc);
            EndPaint(hwnd, &ps);
            return 0;
        }
        break;
    case finishLoading:
        state.loading = false;
        ValidateRect(hwnd, nullptr);
        GdiFlush();
        return 0;
    case WM_CLOSE:
        // Dawn releases the surface before closeWindow destroys the HWND.
        if (!state.closing) enqueue(WM_CLOSE);
        state.closing = true;
        return 0;
    case shutdownWindow:
        DestroyWindow(hwnd);
        return 0;
    case WM_DESTROY:
        PostQuitMessage(0);
        return 0;
    case changeTitle: {
        std::string text;
        {
            std::lock_guard<std::mutex> guard(lock);
            text.swap(caption);
            titlePending = false;
        }
        SetWindowTextW(hwnd, wide(text).c_str());
        if (state.loading) updateLoading(hwnd, text);
        return 0;
    }
    case WM_DPICHANGED: {
        state.dpi = HIWORD(w);
        const auto& r = *reinterpret_cast<const RECT*>(l);
        if (state.fullscreen) fitMonitor(hwnd);
        else SetWindowPos(hwnd, nullptr, r.left, r.top, r.right - r.left, r.bottom - r.top,
                          SWP_NOACTIVATE | SWP_NOZORDER);
        return 0;
    }
    case WM_SIZE:
        if (state.loading) InvalidateRect(hwnd, nullptr, FALSE);
        enqueue(msg, w, w == SIZE_MINIMIZED ? 0 : l);
        return 0;
    case WM_CONTEXTMENU: {
        POINT p{GET_X_LPARAM(l), GET_Y_LPARAM(l)};
        if (l != -1 && SendMessageW(hwnd, WM_NCHITTEST, 0, l) != HTCLIENT) break;
        contextMenu(hwnd, p);
        return 0;
    }
    case WM_SYSKEYDOWN: case WM_KEYDOWN:
        if (w == VK_ESCAPE) return windowProc(hwnd, WM_CLOSE, 0, 0);
        if (w == VK_RETURN && (l & (1L << 29))) {
            if (!(l & (1L << 30))) fullscreen(hwnd);
            return 0;
        }
        enqueue(WM_KEYDOWN, w, l);
        if (msg == WM_KEYDOWN) return 0;
        break; // Preserve system keys such as Alt+F4.
    case WM_SYSKEYUP: case WM_KEYUP:
        enqueue(WM_KEYUP, w, l);
        if (msg == WM_KEYUP) return 0;
        break;
    case WM_ENTERMENULOOP: case WM_ENTERSIZEMOVE: case WM_KILLFOCUS:
        state.hasMouse = false;
        if (state.buttons && GetCapture() == hwnd) ReleaseCapture();
        enqueue(WM_KILLFOCUS);
        break;
    case WM_EXITMENULOOP: case WM_EXITSIZEMOVE: case WM_SETFOCUS:
        if (GetFocus() == hwnd) enqueue(WM_SETFOCUS);
        break;
    case WM_CAPTURECHANGED:
        if (state.buttons) enqueue(WM_KILLFOCUS);
        state.buttons = 0;
        break;
    case WM_LBUTTONDOWN: case WM_MBUTTONDOWN:
        SetFocus(hwnd);
        SetCapture(hwnd);
        state.mouse = {GET_X_LPARAM(l), GET_Y_LPARAM(l)};
        state.hasMouse = true;
        state.buttons |= msg == WM_LBUTTONDOWN ? MK_LBUTTON : MK_MBUTTON;
        enqueue(msg, w, l);
        return 0;
    case WM_LBUTTONUP: case WM_MBUTTONUP:
        state.buttons &= ~(msg == WM_LBUTTONUP ? MK_LBUTTON : MK_MBUTTON);
        enqueue(msg, w, l);
        if (!state.buttons && GetCapture() == hwnd) ReleaseCapture();
        return 0;
    case WM_MOUSEMOVE: {
        POINT p{GET_X_LPARAM(l), GET_Y_LPARAM(l)};
        if (!state.hasMouse) state.mouse = p;
        enqueue(msg, w, l, p.x - state.mouse.x, p.y - state.mouse.y);
        state.mouse = p;
        state.hasMouse = true;
        return 0;
    }
    case WM_MOUSEWHEEL: {
        POINT p{GET_X_LPARAM(l), GET_Y_LPARAM(l)};
        ScreenToClient(hwnd, &p);
        enqueue(msg, w, MAKELPARAM(p.x, p.y));
        return 0;
    }
    }
    return DefWindowProcW(hwnd, msg, w, l);
}

void runWindow(int width, int height, bool hidden, std::promise<HWND> ready) {
    HMODULE user = GetModuleHandleW(L"user32.dll");
    auto dpi = reinterpret_cast<decltype(&SetThreadDpiAwarenessContext)>(
        GetProcAddress(user, "SetThreadDpiAwarenessContext"));
    if (!dpi || !dpi(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)) SetProcessDPIAware();
    WNDCLASSW wc{};
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpfnWndProc = windowProc;
    wc.lpszClassName = windowClass;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    if (!RegisterClassW(&wc)) { ready.set_value(nullptr); return; }

    auto adjust = reinterpret_cast<decltype(&AdjustWindowRectExForDpi)>(
        GetProcAddress(user, "AdjustWindowRectExForDpi"));
    auto systemDpi = reinterpret_cast<decltype(&GetDpiForSystem)>(GetProcAddress(user, "GetDpiForSystem"));
    state.dpi = systemDpi ? systemDpi() : 96;
    state.loading = !hidden;
    const DWORD style = hidden ? WS_POPUP : WS_OVERLAPPEDWINDOW;
    int x = 0, y = 0;
    if (!hidden) {
        RECT frame{}, work{};
        if (!adjust || !adjust(&frame, style, FALSE, 0, state.dpi))
            AdjustWindowRectEx(&frame, style, FALSE, 0);
        const int borders = frame.right - frame.left, chrome = frame.bottom - frame.top;
        if (!SystemParametersInfoW(SPI_GETWORKAREA, 0, &work, 0))
            work = {0, 0, GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)};
        const int maxW = std::max(1, int(work.right - work.left) - borders);
        const int maxH = std::max(1, int(work.bottom - work.top) - chrome);
        if (width > maxW || height > maxH) {
            // Keep exact 16:9 pixels on the default path. Honour custom aspect ratios too.
            if (width * 9 == height * 16 && maxW >= 16 && maxH >= 9) {
                const int units = std::min(maxW / 16, maxH / 9);
                width = units * 16;
                height = units * 9;
            } else {
                const double scale = std::min(double(maxW) / width, double(maxH) / height);
                width = std::max(1, int(width * scale + .5));
                height = std::max(1, int(height * scale + .5));
            }
        }
        x = work.left + (maxW - width) / 2;
        y = work.top + (maxH - height) / 2;
        width += borders;
        height += chrome;
    }
    HWND hwnd = CreateWindowExW(0, windowClass, L"Ultra Water", style,
        x, y, width, height, nullptr, nullptr, wc.hInstance, nullptr);
    if (hwnd && !hidden) {
        ShowWindow(hwnd, SW_SHOW);
        UpdateWindow(hwnd);
    }
    if (hwnd) {
        RECT r{};
        GetClientRect(hwnd, &r);
        enqueue(WM_SIZE, 0, MAKELPARAM(r.right, r.bottom));
    }
    ready.set_value(hwnd);
    MSG message{};
    while (hwnd && GetMessageW(&message, nullptr, 0, 0) > 0) {
        if (message.message != WM_SYSKEYDOWN || message.wParam != VK_RETURN)
            TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    if (hwnd && IsWindow(hwnd)) DestroyWindow(hwnd);
    UnregisterClassW(windowClass, wc.hInstance);
}

std::string keyCode(const Event& e) {
    const auto k = e.w;
    const bool ext = (e.l & (1L << 24)) != 0;
    if (k >= 'A' && k <= 'Z') return std::string("Key") + char(k);
    if (k >= '0' && k <= '9') return std::string("Digit") + char(k);
    if (k >= VK_NUMPAD0 && k <= VK_NUMPAD9) return "Numpad" + std::to_string(k - VK_NUMPAD0);
    if (k >= VK_F1 && k <= VK_F24) return "F" + std::to_string(k - VK_F1 + 1);
    switch (k) {
    case VK_UP: return "ArrowUp";
    case VK_DOWN: return "ArrowDown";
    case VK_LEFT: return "ArrowLeft";
    case VK_RIGHT: return "ArrowRight";
    case VK_SHIFT: return ((e.l >> 16) & 255) == 0x36 ? "ShiftRight" : "ShiftLeft";
    case VK_CONTROL: return ext ? "ControlRight" : "ControlLeft";
    case VK_MENU: return ext ? "AltRight" : "AltLeft";
    case VK_RETURN: return ext ? "NumpadEnter" : "Enter";
    case VK_SPACE: return "Space";
    case VK_TAB: return "Tab";
    case VK_BACK: return "Backspace";
    case VK_DELETE: return "Delete";
    case VK_HOME: return "Home";
    case VK_END: return "End";
    case VK_PRIOR: return "PageUp";
    case VK_NEXT: return "PageDown";
    default: return "Unidentified";
    }
}

V toJs(const Event& e) {
    V item = object();
    auto type = [&](const char* name) { set(item, "type", string(name)); };
    if (e.msg == WM_CLOSE) type("close");
    else if (e.msg == WM_SIZE) {
        type("resize");
        set(item, "width", number(LOWORD(e.l)));
        set(item, "height", number(HIWORD(e.l)));
    } else if (e.msg == WM_KILLFOCUS || e.msg == WM_SETFOCUS) {
        type(e.msg == WM_KILLFOCUS ? "blur" : "focus");
    } else if (e.msg == WM_COMMAND) {
        type("command");
        const auto id = e.w;
        if (id >= sceneId && id < sceneId + std::size(scenes)) {
            set(item, "command", string("scene"));
            set(item, "value", string(scenes[id - sceneId]));
        } else if (id >= waterId && id < waterId + std::size(colours)) {
            set(item, "command", string("water"));
            set(item, "value", string(colours[id - waterId]));
        } else set(item, "command", string(id == tourId ? "tour" : id == pilotId ? "pilot" : "hud"));
    } else {
        set(item, "shiftKey", flag(e.shift));
        set(item, "ctrlKey", flag(e.ctrl));
        set(item, "altKey", flag(e.alt));
        if (e.msg == WM_KEYDOWN || e.msg == WM_KEYUP) {
            type(e.msg == WM_KEYDOWN ? "keydown" : "keyup");
            const auto code = keyCode(e);
            std::string key = code;
            if (e.w >= 'A' && e.w <= 'Z') key = char(e.w + (e.shift ? 0 : 'a' - 'A'));
            if (e.w >= '0' && e.w <= '9') key = char(e.w);
            if (e.w == VK_SHIFT) key = "Shift";
            if (e.w == VK_CONTROL) key = "Control";
            if (e.w == VK_MENU) key = "Alt";
            if (e.w == VK_SPACE) key = " ";
            set(item, "key", string(key));
            set(item, "code", string(code));
            set(item, "repeat", flag(e.msg == WM_KEYDOWN && (e.l & (1L << 30))));
        } else {
            type(e.msg == WM_MOUSEMOVE ? "mousemove" : e.msg == WM_MOUSEWHEEL ? "wheel" :
                 e.msg == WM_LBUTTONDOWN || e.msg == WM_MBUTTONDOWN ? "mousedown" : "mouseup");
            set(item, "clientX", number(GET_X_LPARAM(e.l)));
            set(item, "clientY", number(GET_Y_LPARAM(e.l)));
            set(item, "movementX", number(e.dx));
            set(item, "movementY", number(e.dy));
            set(item, "buttons", number((e.w & MK_LBUTTON ? 1 : 0) | (e.w & MK_MBUTTON ? 4 : 0)));
            set(item, "button", number(e.msg == WM_MBUTTONDOWN || e.msg == WM_MBUTTONUP ? 1 : 0));
            if (e.msg == WM_MOUSEWHEEL) set(item, "deltaY", number(-GET_WHEEL_DELTA_WPARAM(e.w)));
        }
    }
    return item;
}
} // namespace

HWND makeWindow(int width, int height, bool hidden) {
    closeWindow();
    std::promise<HWND> started;
    auto ready = started.get_future();
    ui = std::thread(runWindow, width, height, hidden, std::move(started));
    player = ready.get();
    waitingForFrame = player && !hidden;
    if (!player) closeWindow();
    return player;
}

V pumpWindow() {
    {
        std::lock_guard<std::mutex> guard(lock);
        batch.swap(pending);
    }
    V events = arrayOf(static_cast<uint32_t>(batch.size()));
    for (uint32_t i = 0; i < batch.size(); ++i) put(events, i, toJs(batch[i]));
    batch.clear();
    return events;
}

void setTitle(const std::string& title) {
    if (!player) return;
    // bootWater reports 100% before the first Present. Synchronize just this
    // transition so a queued WM_PAINT can never draw on the live swapchain.
    if (waitingForFrame && (title.find("100%") != std::string::npos || title.find('%') == std::string::npos)) {
        waitingForFrame = false;
        SendMessageW(player, finishLoading, 0, 0);
    }
    std::lock_guard<std::mutex> guard(lock);
    caption = title;
    if (!titlePending) titlePending = PostMessageW(player, changeTitle, 0, 0) != FALSE;
}

void closeWindow() {
    if (player) {
        PostMessageW(player, WM_CANCELMODE, 0, 0);
        PostMessageW(player, shutdownWindow, 0, 0);
        player = nullptr;
    }
    if (ui.joinable()) ui.join();
    pending.clear();
    batch.clear();
    titlePending = false;
}
