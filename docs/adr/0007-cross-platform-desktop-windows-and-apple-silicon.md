# 0007: Cross-Platform Desktop Edition (Windows DX12 + macOS Apple Silicon Metal)

The Desktop Edition targets both Windows PC (DirectX 12, RTX-class GPUs) and macOS Apple Silicon (Metal 3, specifically tuned to stay smooth and cool on a fanless M4 MacBook Air) from one Unreal Engine 5.3 codebase. All custom HLSL shaders use Unreal cross-platform macros (auto-compiled to Metal Shading Language on macOS), all offline pipeline tools compile cleanly with both MSVC (Windows) and Clang (macOS) via paired `.ps1` and `.sh` wrappers, and the 6 Quality Presets span fanless M4 thermal budgets (`F1`–`F3` using TSR upscaling and Software Lumen) up through RTX 5080 Hardware Lumen and Path Tracing (`F4`–`F6`).

## Consequences

- Because Unreal Engine 5 cannot reliably cross-compile native macOS `.app` packages from Windows, the Windows machine builds and verifies Windows builds while the M4 MacBook Air compiles/packages the native macOS `.app` locally via a single provided `.sh` script after `git pull`.
- No DirectX-only shader intrinsics, Windows-only C++ headers, or Windows-only UE5 plugins (such as `OptiXDenoise`) may be required by default; cross-platform `OpenImageDenoise` and portable C++20 remain mandatory.
