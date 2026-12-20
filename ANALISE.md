# Análise Técnica do Plugin CPM para Blockbench (`cpm_plugin.js`)

Esta análise documenta o funcionamento completo do fluxo de exportação de projetos do Blockbench (`.bbmodel`) para projetos do Customizable Player Models (`.cpmproject`), com base exclusivamente nas fontes oficiais inspecionadas:

- **Repositório oficial `tom5454/CustomPlayerModels`** (licença MIT):
  - `Blockbench/cpm_plugin.js` (versão de registro no plugin compilado: **`0.6.28_pre1`**, `min_version: "5.0.0"`, `Plugin.register('cpm_plugin', ...)`; último commit no repositório referente à release **`0.6.28a`** em 2026-12-11, SHA `d7981b502b64916ca116b74d32d85d797f4e52c8`).
  - `Blockbench/README.MD` e `Blockbench/old/README.MD` (aponta para `Web/` como código-fonte do plugin).
  - Código-fonte Java/GWT (UGWT) em `Web/src/blockbench/java/com/tom/cpm/blockbench/**`, `Web/src/main/java/**`, e loaders compartilhados em `CustomPlayerModels/src/shared/java/com/tom/cpm/shared/**`.
- **Documentação oficial do Blockbench (`blockbench.net/wiki/docs/bbmodel/`)** e código-fonte de referência do Blockbench (`JannisX11/blockbench`: `js/formats/bbmodel.js`, `js/outliner/outliner.js`, `js/outliner/types/cube.js`, `js/outliner/types/group.js`, `js/animations/animation.js`, `js/animations/keyframe.js`, `js/animations/timeline_animators.js`, `js/texturing/textures.js`).
- **Wiki oficial do CPM (`github.com/tom5454/CustomPlayerModels/wiki`)**: páginas `Modelling`, `Texturing`, `Animations`, `Exporting`.

> **Nota arquitetural importante:** O arquivo `Blockbench/cpm_plugin.js` (~2,65 MB) é um bundle JavaScript compilado via **GWT / UGWT** a partir dos módulos Java em `Web/src/blockbench/` e `CustomPlayerModels/src/shared/`. Ele encapsula classes Java convertidas para JS (inclusive `ar.com.hjg.pngj` para PNG e wrappers JsInterop `$$ugwt_m_<Nome>_$$` que mapeiam diretamente para as variáveis globais do Blockbench em tempo de execução).

---

## 1. Fluxo de Exportação Passo a Passo

Quando o usuário aciona a exportação (`File -> Export -> Export Customizable Player Models Project` / `CPMCodec.codec.export()`), o plugin executa a sequência abaixo (`ProjectConvert.java`, `BlockbenchExport.java`, `ProjectIO.java`):

### Etapa 0 — Pré-condição e inicialização do `Editor`
1. `ProjectConvert.compile(options)` chama `ProjectConvert.convertToCPM()`.
2. Cria um `new Editor()` com `BBUI`, chama `editor.reinit()` e `editor.loadDefaultPlayerModel()`, que:
   - Inicializa `editor.project = new ProjectFile()`.
   - Define `skinType = SkinType.DEFAULT` (`"default"`), `hideHeadIfSkull = true`, `removeArmorOffset = true`, `removeBedOffset = false`, `enableInvisGlow = false`.
   - Cria os 6 elementos raiz padrão em `editor.elements` (`ElementType.ROOT_PART` para `PlayerModelParts`: `head`, `body`, `left_arm`, `right_arm`, `left_leg`, `right_leg`, ignorando `CUSTOM_PART`).
   - Inicializa `textures.get(TextureSheetType.SKIN)` com a textura padrão de skin (`64x64`).
3. Instancia `new BlockbenchExport(editor, openWarn)` e chama `doExport()`.

### Etapa 1 — Leitura e carregamento das texturas (`BlockbenchExport.doExport`, linhas 123–156 e 887–918)
1. Obtém a lista de grupos via `Global.getAllGroups()` (travessia pré-ordem em profundidade de `Outliner.root`).
2. Analisa `Texture.all`:
   - **Se `Texture.all.length == 1`**: assume que a única textura é `TextureSheetType.SKIN` (`"skin"`), agenda seu carregamento e registra `skinUV.texId = skin.uuid`.
   - **Se `Texture.all.length != 1`**: percorre cada `Texture` tentando casar `tex.name` (case-insensitive) com `<Tipo>` ou `<Tipo>.png` dentre `TextureSheetType.VALUES` (`skin`, `list_icon`, `cape`, `elytra`, `armor1`, `armor2`).
     - Se não casar com nenhum tipo conhecido, adiciona aviso `unknownTexture` e pula a textura.
     - Se casar, registra `uvMul.get(tst).texId = tex.uuid` e agenda `loadTexture(tex, tst)`.
3. Em `loadTexture(t, tst)`:
   - Cria `ETextures` em `editor.textures` se ainda não existir, com `size = tst.getDefSize()` (`64x64` para `skin`, `64x32` para `cape`/`elytra`/`armor1`/`armor2`, `8x8` para `list_icon`).
   - Para folhas editáveis (`tst.editable == true`: `SKIN`, `CAPE`, `ELYTRA`, `LIST_ICON`), busca os bytes de `t.source` (data URL), decodifica a imagem, define `fe.provider.size = new Vec2i(t.uv_width, t.uv_height)`, `fe.setImage(img)` e `fe.setEdited(true)`.
   - Para folhas não editáveis (`ARMOR1`, `ARMOR2`), marca apenas presença no mapa `editor.textures` (sem decodificar `t.source`).

### Etapa 2 — Conversão de cubos soltos na raiz (`Cube.parent == Group.ROOT`, linhas 158–186)
Percorre `Cube.all`. Para todo cubo cujo `cube.parent == Group.ROOT` (`"root"`):
1. Cria `ModelElement` normal (`texture = true`) e adiciona como filho de `body` (`PlayerModelParts.BODY`).
2. Copia `showInEditor = cube.visibility`, `mirror = cube.mirror_uv`, `name = cube.name`.
3. Transforma posição, rotação, tamanho e offset:
   - `pos`: `cube.origin` com `pos.y += 24` *(observação: no código oficial de `BlockbenchExport.java` linhas 162–165, `pos.x` e `pos.y` têm `* 1`, diferente dos grupos onde `x` e `y` são invertidos)*.
   - `rotation`: `(-cube.rotation.x, -cube.rotation.y, cube.rotation.z)`.
   - `size`: `cube.to - cube.from`.
   - `offset`: `(or.x - size.x - fr.x, or.y - size.y - fr.y, fr.z - or.z)`.
4. Converte UVs via `convertUV(me, cube)` e arredonda decimais (`fixDecimals`).

### Etapa 3 — Geração de subgrupos de rotação para cubos rotacionados (linhas 188–224)
Como o formato CPM aplica rotações em nível de elemento/osso e um cubo rotacionado no Blockbench pode coexistir com outros cubos no mesmo grupo, o plugin percorre uma cópia de `all` (`all.slice()`):
1. Para cada `group`, percorre `group.children` em ordem reversa (`forEachReverse`).
2. Para cada filho que seja `Cube` com `cube.export == true` e `!cube.rotation.allEqual(0)`:
   - Procura um subgrupo sintético já criado neste `group` cujo `s.rotation` seja igual a `cube.rotation` e cujo `origin` seja compatível:
     - Se houver mais de 1 eixo rotacionado (`s.rotation.hasValues(1)`), exige `s.origin.equals(cube.origin)`.
     - Se houver apenas 1 eixo rotacionado, exige igualdade de `origin` nos eixos onde `rotation == 0`.
   - Se não existir, cria um `Group` sintético (`is_rotation_subgroup = true`, `name = cube.name + "_r1"` tornado único em `all`, `origin = cube.origin`, `rotation = cube.rotation`, `parent = group`), insere em `all` logo após `group` (`all.splice(...)`) e adiciona `cube` em `sub.children`.
   - Nota: no array `group.children` original o cubo continua presente, mas nos passos seguintes cubos com `!cube.rotation.allEqual(0)` dentro de grupos onde `!group.is_rotation_subgroup` são ignorados.

### Etapa 4 — Exportação dos grupos raiz (`group.parent == Group.ROOT`, linhas 226–286)
Percorre `all`:
1. Filtra por `(group instanceof Group || group.is_catch_bone) && group.export && group.parent == Group.ROOT`.
2. Resolve o nome do grupo contra `PlayerModelParts` ou `RootModelType` (case-insensitive):
   - Se terminar com `"_dup"`: remove `"_dup"`, busca a `VanillaModelPart`. Se válida, cria um novo `ModelElement(editor, ElementType.ROOT_PART, part)` com `duplicated = true` e `storeID = Math.abs(new Random().nextLong())`, adicionando a `editor.elements`.
   - Caso contrário: obtém o `ModelElement` raiz existente (ou cria se for `RootModelType`) via `getPart(part)`.
   - Se `part == null`: registra aviso `unknownRoot` e ignora este grupo e sua subárvore.
3. Configura o `ModelElement` raiz:
   - `me.hidden = true` (o plugin sempre oculta a geometria vanilla da parte raiz, pois os cubos exportados estarão como filhos dela).
   - `me.disableVanillaAnim = group.disableVanillaAnim` (`cpm_dva`).
   - Registra `uuidLookup.put(group.uuid, me)`.
   - Calcula posição e rotação relativas ao padrão vanilla da parte:
     - `o = (-group.origin.x, -group.origin.y + 24, group.origin.z)`.
     - `me.rotation = (-group.rotation.x, -group.rotation.y, group.rotation.z)`.
     - Obtém `pv = DirectParts.getPartOverrides(part, editor.skinType)` e faz `o = o.sub(pv.getPos())`.
     - Se `part.getCopyFrom() != null` (partes de armadura que copiam de parte do jogador): subtrai `e.rotation` e `e.pos` da parte base `p`.
     - Senão, se `pv instanceof DirectPartValues` (`CAPE`, `ELYTRA_LEFT`, `ELYTRA_RIGHT`): subtrai `pv.getRotation()` de `me.rotation`.
     - Define `me.pos = o` e aplica `fixDecimals(me)`.
   - Registra `modelTree.put(group.uuid, new CPMElem(me))`.
4. Para cada filho direto `Cube` do grupo raiz (com `cube.export` e `(cube.rotation == 0 || group.is_rotation_subgroup)`):
   - Cria um `ModelElement` normal filho de `me`, chama `convert(e, group, cube)` e `fixDecimals(e)`.

### Etapa 5 — Exportação de subgrupos não-raiz e mesclagem de hierarquia (linhas 288–331)
Percorre `all` novamente para `group.parent != Group.ROOT`:
1. Filtra por `(group instanceof Group || group.is_catch_bone) && group.export && group.parent != Group.ROOT`.
2. Calcula transformação relativa ao grupo pai:
   - `rot = (-group.rotation.x, -group.rotation.y, group.rotation.z)`.
   - `o = (-(group.origin.x - group.parent.origin.x), -(group.origin.y - group.parent.origin.y), group.origin.z - group.parent.origin.z)`.
3. Coleta os cubos diretos exportáveis do grupo (`cube.export && (cube.rotation == 0 || group.is_rotation_subgroup)`):
   - **0 cubos diretos:** cria 1 `CPMElem(group, null, rot, fo)` (osso vazio de tamanho `0,0,0`).
   - **1 cubo direto:** cria 1 `CPMElem(group, cube, rot, fo)` — fundindo grupo e cubo em um único `ModelElement`!
   - **> 1 cubos diretos:** cria 1 `CPMElem(group, null, rot, fo)` como nó-pai (tamanho `0,0,0`) e adiciona todos os `CPMElem` dos cubos como filhos com `resetTransform()` (`pos = 0`, `rot = 0`, `reGrouped = true`).
4. Vincula ao nó pai `modelTree.get(group.parent.uuid)` (se `null`, registra aviso `cubeSkipped` e descarta).
5. Materializa toda a árvore chamando `CPMElem.finishConvert()` a partir dos nós raiz:
   - Para cada `CPMElem`: cria `ModelElement`, aplica `pos`, `rotation`, `texture = true`, e:
     - Se `cube != null`: `showInEditor = cube.visibility`, `convert(part, group, cube)` e (se `!reGrouped`) `convertGroup(part, group)`.
     - Se `cube == null`: `name = group.name`, `size = (0,0,0)`, `convertGroup(part, group)`.
     - Executa `fixDecimals(part)`: `size` (1 casa decimal), `pos` (2 casas), `rotation` (1 casa), `offset` (2 casas), usando `RoundingMode.HALF_UP`.
6. Executa `postConvert` (resolução dos links `copyTransform` por `uuid` via `uuidLookup`, pois o alvo pode aparecer depois na árvore).

#### Detalhes de `convert(elem, group, cube)` (linhas 930–952 e 987–1085)
- `elem.name = cube.name`
- `elem.mcScale = cube.inflate`
- `elem.size = cube.to - cube.from`
- `elem.offset`:
  - `offset.x = group.origin.x - cube.to.x`
  - `offset.y = -cube.from.y - elem.size.y + group.origin.y`
  - `offset.z = cube.from.z - group.origin.z`
- `elem.glow = cube.glow` (`cpm_glow`)
- `elem.recolor = (rc != -1)`; se `rc != -1`, `elem.rgb = rc` (`cpm_recolor`)
- `elem.extrude = cube.extrude` (`cpm_extrude`)
- `convertUV(elem, cube)`:
  - Descobre a `TextureSheetType` da raiz (`elem.getRoot().typeData`): `SKIN` por padrão, ou folha de `RootGroups` se `RootModelType`.
  - **Box UV**: se `cube.box_uv` e nenhuma dimensão `size.x/y/z` for decimal (`abs(v - floor(v)) > 0.01f`), usa `u = uv_offset.x`, `v = uv_offset.y`, `textureSize = 1` (registrados via `DecimalFixOp`), `mirror = cube.mirror_uv`.
  - **Per-face UV**: caso contrário, cria `PerFaceUV` para `Direction.VALUES` (`DOWN`, `UP`, `NORTH`, `SOUTH`, `WEST`, `EAST`):
    - **Atenção ao mapeamento de faces em `Cube.CubeFaces.getFace(dir)`**: `Direction.EAST` lê `cube.faces.west` e `Direction.WEST` lê `cube.faces.east`! (`UP`, `DOWN`, `NORTH`, `SOUTH` leem o mesmo nome).
    - Faces cujo `cf.uv` é `[0, 0, 0, 0]` são removidas.
    - Coordenadas `(sx, sy, ex, ey)` são registradas em `DecimalFixOp`.
    - Rotação de face: para `UP` e `DOWN`, `(cf.rotation + 180) % 360`; para as demais, `cf.rotation`; mapeado para `ROT_0`, `ROT_90`, `ROT_180`, `ROT_270`.
    - `autoUV = Boolean(cube.autouv)`.
  - **Cor sólida vs textura**: se `cube.isColorCube()` (i.e. `box_uv == true` e nenhuma das 6 faces tem `cf.texture` truthy) **e** `cube.getRecolor() != -1`, então `elem.texture = false`. Caso contrário, valida se todas as faces não vazias referenciam `m.texId` (se não, emite aviso `invalidTexture`).
- `CubeData` (`cube.cpm_data`): se contiver `"extrude"`, força `elem.extrude = true`, `elem.faceUV = null` e copia `u`, `v`, `ts`.

#### Detalhes de `convertGroup(elem, group)` (linhas 954–981)
- `uuidLookup.put(group.uuid, elem)`
- `elem.hidden = group.hidden` (`cpm_hidden`)
- `group.copyTransform` (`cpm_copy_transform`): agenda em `postConvert` o parse do JSON, busca `uuidLookup.get(s.uuid)`, cria `CopyTransformEffect` e carrega `px, py, pz, rx, ry, rz, sx, sy, sz, cv, r (copyColor), additive, multiply`.
- `GroupData` (`group.cpm_data`): se contiver `"item"`, casa com `ItemSlot.VALUES`, define `elem.itemRenderer = new ItemRenderer(slot, 0)`, `elem.size = (0,0,0)` e `elem.faceUV = null`.

### Etapa 6 — Pós-processamento de UVs, dados do projeto e animações (`finishExport`, linhas 530–810)
Após todas as texturas terminarem de carregar (`Promise.all(loadedTextures)`):
1. **UV Decimal Fixer (`uvMul` / `DecimalFixOp`)**:
   - Para cada `TextureSheetType` editável com `tex.provider.size * 16 < 16384`: se qualquer `DecimalFixOp` tiver `m - Math.round(m) > 0.05f` (onde `m = val * baseMul * axisMul`), multiplica `m.baseMul *= 16` e `tex.provider.size.x *= 16`, `tex.provider.size.y *= 16`, adicionando aviso informativo `uvDecimalFixer.applied`.
   - Executa `DecimalFixOp.apply()` em todos os elementos (arredonda `sx, sy, ex, ey` multiplicando por `baseMul` no modo Per-Face UV, ou `u, v` sem `baseMul` e `textureSize = baseMul` no modo Box UV).
2. **Metadados do Projeto (`ProjectData` de `Project.cpm_data`)**:
   - Se `pd.animations` não estiver vazio: carrega animações embarcadas antigas/adicionais via `AnimEnc` (usando `uuidLookup` para resolver `"uuid"` dos frames) e `animEnc` (`free` / `def`).
   - Copia `scalingOpt`, `renderPos`, `renderRot`, `renderScl`, `leftHandPos`, `rightHandPos`, `modelId`, `removeArmorOffset`, `animTex` (texturas animadas por `TextureSheetType`), `description` (`ModelDescription`), e flags globais de `Project`: `hideHeadIfSkull`, `removeBedOffset`, `invisGlow`.
3. **Conversão das Animações (`Project.animations.forEach(this::convertAnimation)`)**:
   Para cada `Animation`:
   - Se `anim.type` não for `string`, emite aviso `unknownAnimation` e ignora.
   - Coleta os `BoneAnimator` em `anim.animators` que possuam `ba.hasTransform()` (ao menos 1 keyframe em `position`, `rotation`, `scale`, `cpm_visibility` ou `cpm_color`).
   - Faz o parse de `anim.type` contra `AnimationType` (`CUSTOM_POSE`, `GESTURE`, `LAYER`, `VALUE_LAYER`, `SETUP`, `FINISH`) ou `VanillaPose` (como `POSE`).
   - Trata modos `isStaged()` (`SETUP` / `FINISH`, exigindo `loop == "once"` e prefixo `p:`, `c:` ou `g:` no nome) e modos não-staged:
     - `loop == "loop"`: `ea.loop = type.canLoop()` (somente `GESTURE`).
     - `loop == "once"`: se `!type.canLoop()`, converte `type` para `AnimationType.SETUP` e `name` para `setupName` (`p:<...>`, `c:<nome>`, `g:<nome>`).
     - `loop == "hold"`: gera um `EditorAnim` adicional com `loop = true` contendo **1 frame** amostrado em `ftime = anim.length`, e continua convertendo o restante como `AnimationType.SETUP` com `name = setupName`.
   - Cria `EditorAnim` com `intType = InterpolatorType.LINEAR_SINGLE`, `add = anim.additive`, `command = anim.commandCtrl`, `layerControlled = anim.layerCtrl`, `priority`, `isProperty`, `order`, `group`, `layerDefault`.
   - **Amostragem (Baking) por frames**:
     - Se `!anims.isEmpty()`: `duration = (int) (anim.length * 1000)`, `frameCount = MathHelper.ceil(anim.length * anim.snapping)`.
     - Para `i = 0 .. frameCount - 1`, amostra `ftime = i / (float) anim.snapping`:
       - Para cada `BoneAnimator` com `me = uuidLookup.get(a.uuid)`:
         - Interpola `position`, `rotation`, `scale`, `cpm_color` (se `me.recolor`) usando `Animation.interpolate(...)` (suporta `linear`, `step`, `catmullrom`, `bezier` e `Blockbench.hasFlag("no_interpolations")`, além de `epsilon = 1/1200f` e `Keyframe.calc(...)`).
         - Interpola `cpm_visibility` usando `Animation.interpolateVisible(a, ftime, !me.hidden)` (step para trás: último keyframe com `keyframe.time < time`, ou `!me.hidden`).
         - Aplica inversão de sinais em `pos` (`x *= -1, y *= -1`) e `rot` (`x *= -1, y *= -1`), soma `addPos`/`addRot` se `!ea.add` (incluindo overrides vanilla se `me.type == ROOT_PART`), aplica `limitVec(v, 0, 360, true)` na rotação, e grava `scale`, `show`, `color` no `FrameData`.
         - Marca erro/aviso se escalar um `ROOT_PART` (`rootScaling`) ou se `a.rotation_global` for true (`globalRotation`).

### Etapa 7 — Geração de `storeID`, escrita e empacotamento ZIP (`saveToBlob`, `ProjectIO.saveProject`)
1. `StoreIDGen`: percorre toda a árvore `editor.elements` atribuindo IDs inteiros únicos (`storeID > 0`, `long` positivo aleatório) para todo elemento que não seja parte raiz padrão não-duplicada.
2. `ProjectIO.saveProject(editor, editor.project)` executa os 7 `ProjectPartLoader`s (`PropertiesLoaderV1`, `ElementsLoaderV1`, `TexturesLoaderV1`, `AnimationsLoaderV1`, `DescriptionLoaderV1`, `TagsLoaderV1`, `TemplateLoaderV1`), populando os JSONs e PNGs em memória.
3. `ProjectFile.save()` gera o arquivo ZIP (extensão `.cpmproject`) com compressão `DEFLATE` nível 9.

---

## 2. Todas as APIs do Blockbench Usadas pelo Plugin

Mapeamento completo extraído das classes `proxy/*.java` e confirmado no `cpm_plugin.js`:

| API / Global Blockbench | Membros / Métodos / Propriedades utilizados | Uso principal |
| :--- | :--- | :--- |
| **`Plugin`** / **`Plugins`** | `Plugin.register(id, {name, author, variant, description, version, tags, icon, onload, onunload, min_version})`, `Plugins.all`, `reload()` | Registro e ciclo de vida do plugin |
| **`Blockbench`** | `Blockbench.version`, `on(id, cb)`, `removeListener(id, cb)`, `import(opts, cb)`, `export(opts, cb)`, `writeFile(path, opts, cb)`, `hasFlag("no_interpolations")` | Eventos, I/O de arquivos e flag de interpolação |
| **`Project`** / **`ModelProject`** | `texture_width`, `texture_height`, `name`, `geometry_name`, `box_uv`, `animations`, `format`, `selected_groups`, `ModelProject.all`, além das propriedades registradas: `cpm_hideHeadIfSkull`, `cpm_removeBedOffset`, `cpm_invisGlow`, `cpm_data`, `cpm_dataCache` | Metadados e estado do projeto ativo |
| **`ModelFormat`** / **`Format`** / **`Formats`** | `new ModelFormat({...})`, `id`, `name`, `Formats.delete(FORMAT_ID)`, `Format` (formato ativo), `Format.id`, `format_page.component`, `onActivation`, `onDeactivation` | Registro do formato `"cpm"` |
| **`Codec`** / **`Codecs`** | `new Codec("cpmproject", {...})`, `export()`, `write()`, `dispatchEvent("compile" / "parse")`, `afterDownload`, `afterSave`, `fileName()`, `startPath()`, `Codecs.project.on("parsed", ...)` | Importação/exportação `.cpmproject` e hook pós-parse de `.bbmodel` |
| **`Property`** | `new Property(clazz, type, id, {label, default, condition, exposed})`, `delete()` em `ModelProject`, `Group`, `Cube`, `Animation`, `KeyframeDataPoint` | Definição de campos customizados `cpm_*` |
| **`Group`** / **`getAllGroups`** | `Group.ROOT` (`"root"`), `Group.all`, `Group.uuids`, `getAllGroups()`, `uuid`, `name`, `origin`, `rotation`, `parent`, `children`, `isOpen`, `is_rotation_subgroup`, `is_catch_bone`, `export`, `visibility`, `mesh`, `new Group(props)`, `init()`, `extend()`, `addTo()`, `createUniqueName(all)`, `resolve()`, `remove()`, e props CPM (`cpm_hidden`, `cpm_dva`, `cpm_copy_transform`, `cpm_data`, `cpm_dataCache`) | Leitura e manipulação da hierarquia de ossos |
| **`Cube`** | `Cube.all`, `Cube.preview_controller` (`on`, `removeListener`, `updateGeometry`), `uuid`, `name`, `origin`, `rotation`, `from`, `to`, `uv_offset`, `parent`, `faces` (`up/down/north/south/east/west` com `uv`, `rotation`, `texture`), `mirror_uv`, `visibility`, `export`, `box_uv`, `autouv`, `inflate`, `mesh`, `new Cube(props)`, `extend()`, `addTo()`, `init()`, `applyTexture()`, `remove()`, e props CPM (`cpm_glow`, `cpm_recolor`, `cpm_extrude`, `cpm_data`, `cpm_dataCache`) | Leitura de cubos, geometria, UVs e efeitos CPM |
| **`Outliner`** / **`OutlinerNode`** / **`OutlinerElement`** | `Outliner.selected`, `OutlinerNode.uuid`, `OutlinerNode.cpm_data`, `OutlinerNode.remove()` | Seleção e base de nós do outliner |
| **`Texture`** / **`TextureGenerator`** | `Texture.all`, `name`, `source`, `uuid`, `uv_width`, `uv_height`, `new Texture(props)`, `fromDataURL(url)`, `add(undo)`, `getMaterial()`, `TextureGenerator.paintCubeBoxTemplate(...)` | Leitura de texturas embutidas e dimensões UV |
| **`Animation`** | `Animation.all`, `Animation.selected`, `Animation.prototype.menu`, `name`, `uuid`, `loop`, `animators`, `length`, `playing`, `snapping`, `add(undo)`, e props CPM (`cpm_type`, `cpm_additive`, `cpm_layerCtrl`, `cpm_commandCtrl`, `cpm_priority`, `cpm_order`, `cpm_isProperty`, `cpm_group`, `cpm_layerDefault`) | Leitura e wizard de animações |
| **`BoneAnimator`** / **`GeneralAnimator`** | `BoneAnimator.prototype.channels` (`.set` / `.delete` para `cpm_visibility`, `cpm_color`), `uuid`, `animation`, `muted`, `position`, `rotation`, `scale`, `cpm_visibility`, `cpm_color`, `rotation_global`, `createKeyframe(...)` | Canais de animação por osso |
| **`Keyframe`** / **`KeyframeDataPoint`** | `Keyframe.selected`, `uuid`, `interpolation`, `channel`, `transform`, `bezier_linked`, `time`, `bezier_left_time`, `bezier_left_value`, `bezier_right_time`, `bezier_right_value`, `color`, `data_points`, `getLerp()`, `getBezierLerp()`, `getCatmullromLerp()`, `calc(axis, dp_index)`, `KeyframeDataPoint` (`keyframe`, `x`, `y`, `z`, `cpm_visible`) | Avaliação e interpolação de keyframes |
| **UI, Menus, Toolbars, Undo & Ambiente** | `Action`, `Toggle`, `Menu`, `MenuBar`, `BarItems`, `Toolbars` (`animations`), `Dialog`, `VueComponent`, `Interface.updateInterface()`, `Undo.initEdit` / `finishEdit`, `Timeline.time` / `selected`, `Modes.animate`, `Canvas.updateVisibility` / `updateAllBones`, `Language.data`, `tl()`, `isApp`, `window.require`, `THREE` (`Color`, `MeshBasicMaterial`), `$` (jQuery + `spectrum`), `JSZip` | Integração visual/editor no Blockbench (não necessários na exportação headless) |

---

## 3. Estrutura do Arquivo de Saída (`.cpmproject`)

O arquivo `.cpmproject` gerado pelo plugin é um **arquivo ZIP** (`DEFLATE` nível 9) contendo os seguintes arquivos produzidos por `ProjectIO.saveProject`:

```text
modelo.cpmproject (ZIP)
├── config.json                 # Obrigatório: configuração, propriedades, árvore de elementos e metadados de textura
├── skin.png                    # Opcional (presente se texture "skin" foi carregada/editada)
├── cape.png                    # Opcional (presente se texture "cape" foi carregada/editada)
├── elytra.png                  # Opcional (presente se texture "elytra" foi carregada/editada)
├── list_icon.png               # Opcional (presente se texture "list_icon" foi carregada/editada)
├── anim_enc.json               # Opcional (presente se editor.animEnc != null)
├── description.json            # Opcional (presente se editor.description != null)
├── desc_icon.png               # Opcional (presente se description.icon != null)
└── animations/                 # Pasta com 1 arquivo JSON por EditorAnim
    ├── v_<pose>_<nome>_<uuid>.json   # VanillaPose
    ├── c_<nome>_<uuid>.json          # CustomPose
    └── g_<nome>_<uuid>.json          # Gesture / Layer / ValueLayer / Setup / Finish
```

### 3.1 `config.json`
Produzido por `ProjectIO`, `PropertiesLoaderV1`, `ElementsLoaderV1` e `TexturesLoaderV1`:
- **`version`**: `1` (int).
- **Propriedades globais** (`PropertiesLoaderV1`):
  - `skinType`: `"default"` | `"slim"` | `"unknown"`.
  - `scaling`: float (`0` se desabilitado).
  - `hideHeadIfSkull`: boolean (padrão `true`).
  - `removeArmorOffset`: boolean (padrão `true`).
  - `removeBedOffset`: boolean (padrão `false`).
  - `enableInvisGlow`: boolean (padrão `false`).
  - `modelId`: string (omitido se `null`).
  - `scalingEx`: `{ eye_height, hitbox_width, ..., render_position: {x,y,z}, render_rotation: {x,y,z}, render_scale: {x,y,z} }`.
  - `firstPersonHand`: `{ left: {position, rotation, scale}, right: {position, rotation, scale} }`.
- **Texturas** (`TexturesLoaderV1`):
  - `textures`: objeto por folha (ex.: `skin`, `cape`, `elytra`): `{ customGridSize: boolean, anim: [ { frameTime, frameCount, start: {x,y}, size: {x,y}, from: {x,y}, anX, interpolate } ] }`.
  - `<folha>Size`: `{ x: number, y: number }` para folhas editáveis presentes.
  - `<folha>Tex`: `true` para folhas não-editáveis (`armor1`, `armor2`) quando usadas.
- **Hierarquia de elementos** (`ElementsLoaderV1`):
  - `elements`: array com os nós raiz (`head`, `body`, `left_arm`, `right_arm`, `left_leg`, `right_leg`, raízes duplicadas e `RootModelType` como `cape`, `elytra_left`, `armor_helmet`, etc.).
  - Cada nó raiz contém: `id`, `customPart` (boolean, se `RootModelType`), `show` (`!hidden`), `showInEditor`, `locked`, `pos` (`{x,y,z}`), `rotation` (`{x,y,z}`), `dup` (boolean), `disableVanillaAnim` (boolean), `name`, `nameColor`, `storeID` (presente se `dup` ou `customPart`), `children` (se não vazio).
  - Cada elemento filho em `children` contém:
    - `name`, `show` (`showInEditor`), `texture` (boolean), `textureSize` (int), `offset` (`{x,y,z}`), `pos` (`{x,y,z}`), `rotation` (`{x,y,z}`), `size` (`{x,y,z}`), `rscale` (`{x,y,z}`), `scale` (`{x,y,z}`), `u` (int), `v` (int), `color` (hex sem `#`, ex. `"0"` ou `"ff00ff"`), `mirror` (boolean), `mcScale` (float), `glow` (boolean), `recolor` (boolean), `hidden` (boolean), `singleTex` (boolean), `extrude` (boolean), `locked` (boolean), `nameColor` (int), `storeID` (long positivo).
    - Campos opcionais: `faceUV` (`{ up/down/north/south/east/west: { sx, sy, ex, ey, rot: "0"|"90"|"180"|"270", autoUV } }`), `itemRenderer` (`"head"|"left_hand"|"right_hand"|"left_shoulder"|"right_shoulder"`), `copyTransform` (`{ storeID, px..sz, cv, color, additive, multiply }`), `children`.

### 3.2 `animations/<arquivo>.json`
Produzido por `AnimationsLoaderV1`:
- `name`: `displayName` com prefixo embutido conforme o tipo (`$layer$`, `$value$`, `$pre$`, `$post$`; sem prefixo para `GESTURE`, `POSE` e `CUSTOM_POSE`).
- `additive`: boolean.
- `duration`: int (ms, `length * 1000` se houver animators com keyframes; senão `1000`).
- `priority`: int, `order`: int, `loop`: boolean, `interpolator`: `"linear_single"` (gerado pelo exportador), `layerDefault`: float, `isProperty`: boolean, `group`: string (se não vazio), `command`: boolean, `layerControlled`: boolean, `maxValue`: int (`100`), `interpolateVal`: boolean (`true`), `mustFinish`: boolean (`false`), `hidden`: boolean (`false`).
- `frames`: array de `{ components: [ { storeID, pos: {x,y,z}, rotation: {x,y,z}, color: "<hex>", show: boolean, scale: {x,y,z} } ] }`.

### 3.3 `anim_enc.json` e `description.json` (opcionais)
- `anim_enc.json`: `{ freeLayers: string[], defaultValues: { [layerName]: boolean } }`.
- `description.json`: `{ name, desc, cam: { zoom, look: {x,y,z}, pos: {x,y,z}, copyProt: "normal"|"uuid_lock"|"cloneable" } }`.

---

## 4. Pontos de Atenção e Ambiguidades Verificadas para a Fase 2

1. **Versões de `.bbmodel` (pré-5.0 vs 5.0+)**:
   - No `.bbmodel` 5.0+, `groups` e `outliner` ficam separados na raiz do JSON, e keyframes já vêm sem inversão de eixo.
   - Em `.bbmodel` < 5.0, grupos vêm aninhados dentro de `outliner`, `resolution` global fornece `uv_width`/`uv_height` quando ausentes por textura, e keyframes de `position.x` e `rotation.x/y` vêm invertidos no JSON (o Blockbench desinverte em `processCompatibility`).
2. **Expressões Molang em keyframes**:
   - `Keyframe.calc` no Blockbench avalia expressões Molang além de números literais (ex.: `"math.sin(query.anim_time * 90) * 10"`). Precisaremos decidir/confirmar se projetos alvo usam expressões Molang ou valores numéricos (e se devemos incluir um avaliador Molang leve ou reportar erro claro para expressões não suportadas).
3. **Texturas externas (`path` / `relative_path`) vs embutidas (`source`)**:
   - O plugin oficial lê `t.source` (`data:image/png;base64,...`). Se um `.bbmodel` referenciar arquivo externo em disco (`relative_path` / `path`) sem `source` embutido, o loader pode resolver relativo ao `.bbmodel` ou exigir textura embutida.
4. **Caminhos de aviso interativo no plugin oficial (`WarnEntry`)**:
   - No Blockbench, avisos como `unknownRoot`, `unknownTexture`, `unknownAnimation`, `stagedAnimLooping`, `valueAnimNotLooping`, `unknownStagedAnimation` abrem diálogos para o usuário corrigir manualmente ou continuar ignorando o item. Em CLI headless, devemos logar avisos claros (e falhar em modo estrito `--validate`, ou seguir com o mesmo comportamento de skip do plugin no modo padrão).
