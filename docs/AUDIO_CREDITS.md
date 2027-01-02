# Audio Credits (`web/public/shared/common/audio/`)

All shipped external field recordings are free-to-use (CC0 / CC BY-SA 3.0) sourced from Wikimedia Commons under the `$0` asset budget. Ambient wind, rain, creek babble, footsteps, paper foley, uphill exertion breath cues, and real-time Doppler aircraft turbine/propeller audio retain clean Web Audio procedural synthesis / fallback until additional verified CC0 field recordings are sourced (**RB-006** remains open for full field-recording coverage).

| File | Species / Sound | Author / Recordist | License | Source |
| --- | --- | --- | --- | --- |
| `red_tailed_hawk.ogg` | Red-tailed Hawk (*Buteo jamaicensis*) cry | Jonathon Jongsma | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | [Wikimedia Commons (`XC71575`)](https://commons.wikimedia.org/wiki/File:Buteo_jamaicensis_-_Red-tailed_Hawk_-_XC71575.ogg) |
| `california_quail.ogg` | California Quail (*Callipepla californica*) flock calls | Jonathon Jongsma | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | [Wikimedia Commons (`XC109664`)](https://commons.wikimedia.org/wiki/File:Callipepla_californica_-_California_Quail_-_XC109664.ogg) |
| `scrub_jay.ogg` | California Scrub-Jay (*Aphelocoma californica*) call (recorded in Marin County, CA) | Frank Schulenburg | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Aphelocoma_californica_Sound_2014-08-12.ogg) |

All three bird recordings are decoded lazily into Web Audio buffers via Cache API and played through 3D HRTF `PannerNode` spatialization, with graceful fallback to procedural synthesis if offline or inside a single-file portable build.
