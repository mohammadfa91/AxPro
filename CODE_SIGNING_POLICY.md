# Code Signing Policy

Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

## Team Roles

* **Author / Maintainer:** [@mohammadfa91](https://github.com/mohammadfa91)
* **Reviewer:** [@mohammadfa91](https://github.com/mohammadfa91)
* **Approver:** [@mohammadfa91](https://github.com/mohammadfa91)

## Build Provenance

All signed Windows release installers and executables for **AxPro** are built directly from public source code in [`mohammadfa91/AxPro`](https://github.com/mohammadfa91/AxPro) via automated GitHub Actions workflows defined in [`.github/workflows/release.yml`](.github/workflows/release.yml).

## Privacy Policy

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

In particular, AxPro operates locally offline by default and includes zero telemetry, analytics, or background tracking. Network requests only occur when explicitly initiated by the user:

* **Optional Python Engine Setup:** During installation on Windows, if Python is available, the installer runs `pip install -r engine/requirements.txt` into a local virtual environment (`%LOCALAPPDATA%\AxPro\engine\.venv`).
* **GitHub Release Update Check & Installer Download:** AxPro checks `https://api.github.com/repos/mohammadfa91/AxPro/releases/latest` for newer versions and only downloads or launches an installer from verified GitHub release URLs when the user explicitly clicks **Download** / **Download & Install** in the Updates modal.
* **Local AI Model Downloads:** Users can choose to download open-source ONNX segmentation/upscaling weights (such as BiRefNet / IS-Net / Real-ESRGAN) on demand from the Diagnostics / AI Tools UI.
* **Optional Gemini Auto-Naming:** Only if a user enters their own Google Gemini API key and triggers AI item naming, selected cropped item images are sent to the Gemini API.
