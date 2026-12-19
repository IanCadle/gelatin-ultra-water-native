#pragma once
#ifndef UNICODE
#define UNICODE
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include "common.h"
#include <windows.h>

HWND makeWindow(int width, int height, bool hidden);
V pumpWindow();
void setTitle(const std::string& title);
void closeWindow();
