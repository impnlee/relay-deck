# Third-party notices

impnlee Relay Deck downloads and runs these separate programs. They are not part of impnlee Relay Deck's source code and keep their own licenses.

| Program | Version | License | Source |
| --- | --- | --- | --- |
| MediaMTX | v1.23.0 | MIT | <https://github.com/bluenviron/mediamtx> |
| ndi-streamer | 2.0.1 | MIT | <https://github.com/lowlevelmetal/ndi-streamer> |
| FFmpeg static build (Linux) | 6.0.1 | GPL v3 (as built by johnvansickle.com; includes LGPL libraries) | <https://johnvansickle.com/ffmpeg/> |
| FFmpeg essentials build (Windows) | 9.1 | GPL v3 (as built by gyan.dev; includes LGPL libraries) | <https://www.gyan.dev/ffmpeg/builds/> |
| RTMP2NDI (NDI Starter Pack, Windows NDI sender) | v0.2 | LGPL v3 | <https://github.com/AlexanderBabansky/RTMP2NDI> |
| WinSW (Windows service wrapper) | v2.12.0 | MIT | <https://github.com/winsw/winsw> |

The ndi-streamer binary includes its own FFmpeg libraries. See the `README.md`, `LICENSE` and `CHANGELOG.md` files in its release archive for details.

The FFmpeg archive's license and readme files are copied to `bin/licenses/` by the setup script when present.

## NDI

NDI is a registered trademark of Vizrt NDI AB. On Linux, a separate NDI runtime (`libndi.so`) is needed for NDI output. It is licensed separately under the NDI SDK license and is not included or downloaded by this project. Get it from <https://ndi.video/for-developers/ndi-sdk/download/>. On Windows, the bundled RTMP2NDI sender includes the NDI runtime DLL. No separate NDI SDK is needed there.

## Fonts

The dashboard bundles the following fonts from Google Fonts under the SIL Open Font License 1.1:

- Saira Condensed
- IBM Plex Sans
- IBM Plex Mono
