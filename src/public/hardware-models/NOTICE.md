# KiCad component meshes

The bundled GLB assets are tessellated copies of selected STEP models from the [KiCad 3D Package Library, version 9.0.0](https://gitlab.com/kicad/libraries/kicad-packages3D/-/tree/9.0.0). Copyright and attribution belong to the KiCad library contributors. The meshes retain the library’s [CC BY-SA 4.0 license and exception](https://www.kicad.org/libraries/license/). See [LICENSE.md](LICENSE.md) and the bundled contributor notices.

The conversion changes the format to binary glTF and tessellates curved CAD surfaces. The source manifest with individual STEP links is src/data/hardware-model-sources.json. The importer is tools/import_kicad_models.mjs. The app uses the appropriate model as a package reference when multiple catalog variants share one shape.
