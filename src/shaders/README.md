# Shaders (будущие шаги)

В Шаге 1 используется временный `MeshLambertMaterial` с вершинными цветами.
Здесь появятся кастомные шейдеры:

- `worldMaterial.ts` — основной ShaderMaterial мира (атлас + вершинный свет/AO)
- `waterMaterial.ts` — вода/лава (Герстнер + Beer-Lambert + Fresnel)
- `skyMaterial.ts` — небо (градиент + солнце/луна/звёзды)
