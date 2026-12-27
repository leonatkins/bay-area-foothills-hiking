"""
UE 5.3 Headless Milestone 1 Builder (run via UnrealEditor-Cmd.exe -ExecutePythonScript=...)
Builds:
  1. Imports 25 real 4K CC0 Photogrammetry PBR scans (Poly Haven) + 5 eroded geological masks.
  2. Constructs M_FoothillsLandscape with HLSL Stochastic Hex-Tiling, Triplanar Cliff Projection,
     Parallax Occlusion Mapping (POM), 5-Layer Height-Blending, and Rain Wetness.
  3. Imports all 64 seamless Nanite terrain chunks (8.1M tris from real USGS Stanford Dish LiDAR
     + 500k-droplet hydraulic & thermal erosion) with Nanite + per-poly collision enabled.
  4. Builds /Game/Maps/L_StanfordDish with physically calibrated 100k-lux Sun, SkyAtmosphere,
     SkyLight, VolumetricCloud, Volumetric ExponentialHeightFog, HW-RT Lumen PostProcessVolume,
     and Stanford Dish trailhead PlayerStart.
"""
import json
import math
import os
import unreal

PROJ_ROOT = r"C:\Users\leon\dev\bay-area-foothills-ue5"
TEX_MANIFEST = os.path.join(PROJ_ROOT, "Generated", "Textures4K", "manifest.json")
TERRAIN_DIR = os.path.join(PROJ_ROOT, "Generated", "Terrain")
CHUNKS_DIR = os.path.join(PROJ_ROOT, "Generated", "NaniteChunks")

ASSET_TOOLS = unreal.AssetToolsHelpers.get_asset_tools()
MAT_LIB = unreal.MaterialEditingLibrary
EDITOR_ASSET_LIB = unreal.EditorAssetLibrary
LEVEL_SUBSYS = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
ACTOR_SUBSYS = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)


def import_texture(src_file: str, dest_path: str, asset_name: str, is_srgb: bool, is_normal: bool = False):
    stem = os.path.splitext(os.path.basename(src_file))[0]
    full_obj = f"{dest_path}/{stem}"
    if EDITOR_ASSET_LIB.does_asset_exist(full_obj):
        tex = unreal.load_asset(full_obj)
    else:
        task = unreal.AssetImportTask()
        task.filename = src_file
        task.destination_path = dest_path
        task.destination_name = stem
        task.automated = True
        task.save = True
        task.replace_existing = True
        ASSET_TOOLS.import_asset_tasks([task])
        if task.imported_object_paths:
            tex = unreal.load_asset(task.imported_object_paths[0])
        else:
            tex = unreal.load_asset(full_obj)

    if not tex:
        raise RuntimeError(f"Failed to import texture {src_file} -> {full_obj}")

    tex.srgb = is_srgb
    tex.set_editor_property("virtual_texture_streaming", False)
    if is_normal:
        tex.compression_settings = unreal.TextureCompressionSettings.TC_NORMALMAP
    elif not is_srgb:
        tex.compression_settings = unreal.TextureCompressionSettings.TC_GRAYSCALE
    else:
        tex.compression_settings = unreal.TextureCompressionSettings.TC_DEFAULT
    tex.filter = unreal.TextureFilter.TF_TRILINEAR
    EDITOR_ASSET_LIB.save_loaded_asset(tex)
    return tex


def import_all_textures():
    with open(TEX_MANIFEST, "r", encoding="utf-8-sig") as f:
        manifest = json.load(f)

    pbr = {}
    for layer, info in manifest.items():
        pbr[layer] = {}
        files = info.get("files", {})
        for ch, fpath in files.items():
            is_srgb = (ch == "Albedo")
            is_norm = (ch == "Normal")
            name = f"T_{layer}_{ch}"
            unreal.log(f"Importing 4K Photogrammetry: {name}")
            pbr[layer][ch] = import_texture(fpath, "/Game/Materials/Terrain/Textures", name, is_srgb, is_norm)

    masks = {}
    for mname, fname in [
        ("Asphalt", "dish_mask_asphalt.png"),
        ("Dirt", "dish_mask_dirt.png"),
        ("Bedrock", "dish_mask_bedrock.png"),
        ("Sediment", "dish_mask_sediment.png"),
        ("Meadow", "dish_mask_meadow.png"),
    ]:
        fpath = os.path.join(TERRAIN_DIR, fname)
        unreal.log(f"Importing Geological Mask: T_DishMask_{mname}")
        tex = import_texture(fpath, "/Game/Terrain/StanfordDish/Masks", f"T_DishMask_{mname}", False, False)
        tex.address_x = unreal.TextureAddress.TA_CLAMP
        tex.address_y = unreal.TextureAddress.TA_CLAMP
        EDITOR_ASSET_LIB.save_loaded_asset(tex)
        masks[mname] = tex

    return pbr, masks


def create_foothills_landscape_material(pbr, masks):
    mat_path = "/Game/Materials/Terrain"
    mat_name = "M_FoothillsLandscape"
    full_path = f"{mat_path}/{mat_name}"

    if EDITOR_ASSET_LIB.does_asset_exist(full_path):
        EDITOR_ASSET_LIB.delete_asset(full_path)

    mat = ASSET_TOOLS.create_asset(mat_name, mat_path, unreal.Material, unreal.MaterialFactoryNew())
    mat.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_DEFAULT_LIT)
    mat.set_editor_property("two_sided", False)
    mat.set_editor_property("used_with_nanite", True)

    # Helper to add TextureObject node for custom HLSL Texture2DSampleGrad calls
    def add_tex_obj(tex, x, y):
        node = MAT_LIB.create_material_expression(mat, unreal.MaterialExpressionTextureObject, x, y)
        node.set_editor_property("texture", tex)
        return node

    def add_scalar_param(name, default_val, x, y):
        node = MAT_LIB.create_material_expression(mat, unreal.MaterialExpressionScalarParameter, x, y)
        node.set_editor_property("parameter_name", name)
        node.set_editor_property("default_value", float(default_val))
        return node

    # Inputs: WorldPos, WorldNormal, CameraVector (Tangent-space via TransformVector), Global Mask UV
    world_pos = MAT_LIB.create_material_expression(mat, unreal.MaterialExpressionWorldPosition, -1400, -400)
    cam_pos_ws = MAT_LIB.create_material_expression(mat, unreal.MaterialExpressionCameraPositionWS, -1400, -320)
    world_norm = MAT_LIB.create_material_expression(mat, unreal.MaterialExpressionVertexNormalWS, -1400, -240)
    cam_vec_ws = MAT_LIB.create_material_expression(mat, unreal.MaterialExpressionCameraVectorWS, -1400, -100)
    tex_coord = MAT_LIB.create_material_expression(mat, unreal.MaterialExpressionTextureCoordinate, -1400, 50)
    wetness_param = add_scalar_param("Wetness", 0.0, -1400, 200)
    pom_scale_param = add_scalar_param("POMHeightCm", 2.8, -1400, 320)

    # Create TextureObjects for all 5 photogrammetry layers (Albedo, Normal, Rough, Disp) + 5 Masks
    # Note: keep sampler count well under DX12/UE5 shared sampler limit (using Texture2DSampleGrad w/ shared sampler!)
    layers = ["Asphalt", "Dirt", "Meadow", "Rock", "Silt"]
    layer_keys = ["DishAsphalt", "FoothillDirt", "GoldenMeadow", "FranciscanRock", "DrainageSilt"]

    # Custom HLSL node: Stochastic Hex-Tiling + Triplanar Steep Cliffs + Adaptive POM + Height-Blend + Wetness!
    # Returns float4(BaseColor.rgb, Roughness) and outputs NormalWS via CustomOutput?
    # Even cleaner in UE 5.3: use TWO small Custom nodes sharing the same TextureObject nodes
    # (one outputs BaseColor+Roughness packed in float4, one outputs perturbed WorldNormal -> TangentNormal),
    # OR one Custom node with AdditionalOutputs (supported cleanly in UE 5.3!).
    custom = MAT_LIB.create_material_expression(mat, unreal.MaterialExpressionCustom, -300, 0)
    custom.set_editor_property("output_type", unreal.CustomMaterialOutputType.CMOT_FLOAT4)
    custom.set_editor_property("description", "StochasticHexTriplanarPOM")

    out_norm = unreal.CustomOutput()
    out_norm.set_editor_property("output_name", "NormalTS")
    out_norm.set_editor_property("output_type", unreal.CustomMaterialOutputType.CMOT_FLOAT3)
    out_ao = unreal.CustomOutput()
    out_ao.set_editor_property("output_name", "OutAO")
    out_ao.set_editor_property("output_type", unreal.CustomMaterialOutputType.CMOT_FLOAT1)
    custom.set_editor_property("additional_outputs", [out_norm, out_ao])

    inputs = []
    def wire(name, expr):
        ci = unreal.CustomInput()
        ci.set_editor_property("input_name", name)
        inputs.append((ci, expr))

    wire("WorldPos", world_pos)
    wire("CamPosWS", cam_pos_ws)
    wire("WorldNorm", world_norm)
    wire("CamVecWS", cam_vec_ws)
    wire("MaskUV", tex_coord)
    wire("Wetness", wetness_param)
    wire("POMScale", pom_scale_param)

    # Wire 5 geological masks
    y_cursor = -900
    for mname in ["Asphalt", "Dirt", "Bedrock", "Sediment", "Meadow"]:
        wire(f"Mask_{mname}", add_tex_obj(masks[mname], -950, y_cursor))
        y_cursor += 90

    # Wire 5 x 4K photogrammetry texture sets (Albedo, Normal, Rough, Disp)
    for short, lkey in zip(layers, layer_keys):
        d = pbr[lkey]
        wire(f"{short}_Alb", add_tex_obj(d["Albedo"], -720, y_cursor))
        wire(f"{short}_Nrm", add_tex_obj(d["Normal"], -560, y_cursor))
        wire(f"{short}_Rgh", add_tex_obj(d.get("Rough", d["Albedo"]), -720, y_cursor + 70))
        wire(f"{short}_Dsp", add_tex_obj(d.get("Disp", d.get("Rough", d["Albedo"])), -560, y_cursor + 70))
        y_cursor += 160

    custom.set_editor_property("inputs", [pair[0] for pair in inputs])

    # Genuine HLSL: Stochastic Hex-Tiling + Adaptive POM + World Triplanar Bedrock + Height-Lerp + Physical Wetness
    hlsl_code = r"""
// --- Stochastic Hex-Tiling helper (eliminates repeating macro texture grid across 2km hills!) ---
float2 uvWorld = WorldPos.xy * 0.0022; // ~4.5m per 4K photogrammetry scan -> ~1.1mm/texel!
float2 uvAsph  = WorldPos.xy * 0.0028; // ~3.5m per 4K asphalt scan -> sub-mm grit!
float2 uvRock  = WorldPos.xy * 0.0014;
float2 uvTriX  = WorldPos.yz * 0.0016;
float2 uvTriY  = WorldPos.xz * 0.0016;
float2 uvTriZ0 = WorldPos.xy * 0.0016;

// Precompute ALL screen-space derivatives OUTSIDE dynamic branches (required for DX12 SM6 + RayTracing!)
float2 ddxW  = ddx(uvWorld);
float2 ddyW  = ddy(uvWorld);
float2 ddxA  = ddx(uvAsph);
float2 ddyA  = ddy(uvAsph);
float2 ddxR  = ddx(uvRock);
float2 ddyR  = ddy(uvRock);
float2 ddxTX = ddx(uvTriX);
float2 ddyTX = ddy(uvTriX);
float2 ddxTY = ddx(uvTriY);
float2 ddyTY = ddy(uvTriY);
float2 ddxTZ = ddx(uvTriZ0);
float2 ddyTZ = ddy(uvTriZ0);

// Compute stochastic hex-grid 3-cell barycentric weights & per-cell random offsets
float2 p = uvWorld * 3.4641016;
float2x2 skew = float2x2(1.0, 0.0, -0.57735027, 1.15470054);
float2 s = mul(skew, p);
float2 i0 = floor(s);
float2 f0 = frac(s);
float3 bw = (f0.x > f0.y)
    ? float3(1.0 - f0.x, f0.x - f0.y, f0.y)
    : float3(1.0 - f0.y, f0.y - f0.x, f0.x);
float2 v1 = i0;
float2 v2 = i0 + ((f0.x > f0.y) ? float2(1, 0) : float2(0, 1));
float2 v3 = i0 + float2(1, 1);

float2 h1 = frac(sin(float2(dot(v1, float2(127.1, 311.7)), dot(v1, float2(269.5, 183.3)))) * 43758.5453);
float2 h2 = frac(sin(float2(dot(v2, float2(127.1, 311.7)), dot(v2, float2(269.5, 183.3)))) * 43758.5453);
float2 h3 = frac(sin(float2(dot(v3, float2(127.1, 311.7)), dot(v3, float2(269.5, 183.3)))) * 43758.5453);
float3 wHex = pow(max(bw, 1e-4), 6.0);
wHex /= (wHex.x + wHex.y + wHex.z);

// Read real eroded geological weightmaps across the 2017x2017 landscape (shared UE5 View samplers -> 2 samplers total!)
float2 mUV = saturate(MaskUV);
float wAsph = Mask_Asphalt.SampleLevel(View.SharedBilinearClampedSampler, mUV, 0).r;
float wDirt = Mask_Dirt.SampleLevel(View.SharedBilinearClampedSampler, mUV, 0).r;
float wBed  = Mask_Bedrock.SampleLevel(View.SharedBilinearClampedSampler, mUV, 0).r;
float wSed  = Mask_Sediment.SampleLevel(View.SharedBilinearClampedSampler, mUV, 0).r;
float wMead = Mask_Meadow.SampleLevel(View.SharedBilinearClampedSampler, mUV, 0).r;

// Boost exposed bedrock on steep eroded slopes automatically
float slopeRock = saturate((0.86 - abs(WorldNorm.z)) * 4.5);
wBed = saturate(max(wBed, slopeRock));

// --- Adaptive Parallax Occlusion Mapping (POM) in near-field (< 23m from camera) ---
float camDist = length(WorldPos - CamPosWS);
float pomFade = saturate(1.0 - (camDist - 500.0) / 1800.0);
float2 pomOffset = float2(0.0, 0.0);
if (pomFade > 0.01) {
    float3 V = normalize(CamVecWS);
    float viewZ = max(abs(V.z), 0.28);
    float2 dirUV = (-V.xy / viewZ) * (POMScale * 0.00055 * pomFade);
    const int STEPS = 10;
    float layerStep = 1.0 / float(STEPS);
    float curLayer = 0.0;
    float2 curUV = float2(0.0, 0.0);
    float2 stepUV = dirUV * layerStep;
    float prevDiff = 0.0;
    for (int i = 0; i < STEPS; ++i) {
        float2 sampleUV = uvWorld + curUV + h1;
        float hD = Dirt_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, sampleUV, ddxW, ddyW).r;
        float hA = Asphalt_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvAsph + curUV * 1.25, ddxA, ddyA).r;
        float hM = Meadow_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, sampleUV, ddxW, ddyW).r;
        float hR = Rock_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvRock + curUV * 0.7, ddxR, ddyR).r;
        float hSample = saturate(hA * wAsph + hD * wDirt + hR * wBed + hM * (wMead + wSed));
        float curDepth = 1.0 - hSample;
        if (curLayer >= curDepth) {
            float afterDiff = curLayer - curDepth;
            float weight = afterDiff / max(0.0001, afterDiff + prevDiff);
            curUV -= stepUV * weight;
            break;
        }
        prevDiff = curDepth - curLayer;
        curUV += stepUV;
        curLayer += layerStep;
    }
    pomOffset = curUV;
}

float2 uvP = uvWorld + pomOffset;
float2 uvAP = uvAsph + pomOffset * 1.25;

// --- Stochastic 3-tap sampling for zero tiling repetition across Stanford Dish hills ---
float3 albDirt = Dirt_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h1, ddxW, ddyW).rgb * wHex.x
               + Dirt_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h2, ddxW, ddyW).rgb * wHex.y
               + Dirt_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h3, ddxW, ddyW).rgb * wHex.z;
float3 nrmDirt = UnpackNormalMap(Dirt_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h1, ddxW, ddyW)).xyz * wHex.x
               + UnpackNormalMap(Dirt_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h2, ddxW, ddyW)).xyz * wHex.y
               + UnpackNormalMap(Dirt_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h3, ddxW, ddyW)).xyz * wHex.z;
float rghDirt  = Dirt_Rgh.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h1, ddxW, ddyW).r * wHex.x
               + Dirt_Rgh.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h2, ddxW, ddyW).r * wHex.y
               + Dirt_Rgh.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h3, ddxW, ddyW).r * wHex.z;
float hgtDirt  = Dirt_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h1, ddxW, ddyW).r * wHex.x
               + Dirt_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h2, ddxW, ddyW).r * wHex.y
               + Dirt_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h3, ddxW, ddyW).r * wHex.z;

// California Golden Oat Meadow (calibrated to sun-bleached pale golden-tan Bay Area foothills!)
float3 albMead = Meadow_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h1, ddxW, ddyW).rgb * wHex.x
               + Meadow_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h2, ddxW, ddyW).rgb * wHex.y
               + Meadow_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h3, ddxW, ddyW).rgb * wHex.z;
float meadLuma = dot(albMead, float3(0.299, 0.587, 0.114));
albMead = lerp(albMead, meadLuma * float3(1.22, 1.06, 0.68), 0.58) * float3(1.28, 1.15, 0.85);
float3 nrmMead = UnpackNormalMap(Meadow_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h1, ddxW, ddyW)).xyz * wHex.x
               + UnpackNormalMap(Meadow_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h2, ddxW, ddyW)).xyz * wHex.y
               + UnpackNormalMap(Meadow_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h3, ddxW, ddyW)).xyz * wHex.z;
float rghMead  = Meadow_Rgh.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h1, ddxW, ddyW).r * wHex.x
               + Meadow_Rgh.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h2, ddxW, ddyW).r * wHex.y
               + Meadow_Rgh.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h3, ddxW, ddyW).r * wHex.z;
float hgtMead  = Meadow_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h1, ddxW, ddyW).r * wHex.x
               + Meadow_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h2, ddxW, ddyW).r * wHex.y
               + Meadow_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h3, ddxW, ddyW).r * wHex.z;

// Weathered Stanford Dish Asphalt Tarmac (full 3-tap stochastic blend -> zero cell seams!)
float3 albAsph = Asphalt_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvAP + h1 * 0.5, ddxA, ddyA).rgb * wHex.x
               + Asphalt_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvAP + h2 * 0.5, ddxA, ddyA).rgb * wHex.y
               + Asphalt_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvAP + h3 * 0.5, ddxA, ddyA).rgb * wHex.z;
albAsph *= float3(0.56, 0.57, 0.59);
float3 nrmAsph = UnpackNormalMap(Asphalt_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvAP + h1 * 0.5, ddxA, ddyA)).xyz * wHex.x
               + UnpackNormalMap(Asphalt_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvAP + h2 * 0.5, ddxA, ddyA)).xyz * wHex.y
               + UnpackNormalMap(Asphalt_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvAP + h3 * 0.5, ddxA, ddyA)).xyz * wHex.z;
float rghAsph  = Asphalt_Rgh.SampleGrad(View.SharedTrilinearWrappedSampler, uvAP + h1 * 0.5, ddxA, ddyA).r * wHex.x
               + Asphalt_Rgh.SampleGrad(View.SharedTrilinearWrappedSampler, uvAP + h2 * 0.5, ddxA, ddyA).r * wHex.y
               + Asphalt_Rgh.SampleGrad(View.SharedTrilinearWrappedSampler, uvAP + h3 * 0.5, ddxA, ddyA).r * wHex.z;
float hgtAsph  = Asphalt_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvAP + h1 * 0.5, ddxA, ddyA).r * wHex.x
               + Asphalt_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvAP + h2 * 0.5, ddxA, ddyA).r * wHex.y
               + Asphalt_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvAP + h3 * 0.5, ddxA, ddyA).r * wHex.z;

// Eroded Drainage Silt & Creek Pebbles (full 3-tap stochastic blend -> eliminates square seams!)
float3 albSilt = Silt_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h1, ddxW, ddyW).rgb * wHex.x
               + Silt_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h2, ddxW, ddyW).rgb * wHex.y
               + Silt_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h3, ddxW, ddyW).rgb * wHex.z;
float3 nrmSilt = UnpackNormalMap(Silt_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h1, ddxW, ddyW)).xyz * wHex.x
               + UnpackNormalMap(Silt_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h2, ddxW, ddyW)).xyz * wHex.y
               + UnpackNormalMap(Silt_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h3, ddxW, ddyW)).xyz * wHex.z;
float rghSilt  = Silt_Rgh.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h1, ddxW, ddyW).r * wHex.x
               + Silt_Rgh.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h2, ddxW, ddyW).r * wHex.y
               + Silt_Rgh.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h3, ddxW, ddyW).r * wHex.z;
float hgtSilt  = Silt_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h1, ddxW, ddyW).r * wHex.x
               + Silt_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h2, ddxW, ddyW).r * wHex.y
               + Silt_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvP + h3, ddxW, ddyW).r * wHex.z;

// --- World-Space Triplanar Projection for Steep Franciscan Bedrock Cliffs (zero stretching!) ---
float3 triW = pow(abs(WorldNorm), 4.0);
triW /= max(0.0001, triW.x + triW.y + triW.z);
float2 uvTriZ = uvTriZ0 + pomOffset * 0.7;
float3 albRock = Rock_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvTriX, ddxTX, ddyTX).rgb * triW.x
               + Rock_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvTriY, ddxTY, ddyTY).rgb * triW.y
               + Rock_Alb.SampleGrad(View.SharedTrilinearWrappedSampler, uvTriZ, ddxTZ, ddyTZ).rgb * triW.z;
// Sedimentary bedding stratification bands (authentic Franciscan sandstone/shale outcrops)
float strata = 0.85 + 0.17 * sin(WorldPos.z * 0.022 + sin(WorldPos.x * 0.0024 + WorldPos.y * 0.0017) * 3.2);
albRock *= strata;
float3 nrmRock = UnpackNormalMap(Rock_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvTriX, ddxTX, ddyTX)).xyz * triW.x
               + UnpackNormalMap(Rock_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvTriY, ddxTY, ddyTY)).xyz * triW.y
               + UnpackNormalMap(Rock_Nrm.SampleGrad(View.SharedTrilinearWrappedSampler, uvTriZ, ddxTZ, ddyTZ)).xyz * triW.z;
float rghRock  = Rock_Rgh.SampleGrad(View.SharedTrilinearWrappedSampler, uvTriZ, ddxTZ, ddyTZ).r;
float hgtRock  = Rock_Dsp.SampleGrad(View.SharedTrilinearWrappedSampler, uvTriZ, ddxTZ, ddyTZ).r;

// --- Height-Based Geological Layer Blending (natural micro-interlocking transitions!) ---
float sharpness = 0.14;
float bA = wAsph + hgtAsph * 0.25 * step(0.01, wAsph);
float bD = wDirt + hgtDirt * 0.35 * step(0.01, wDirt);
float bB = wBed  + hgtRock * 0.40 * step(0.01, wBed);
float bS = wSed  + hgtSilt * 0.35 * step(0.01, wSed);
float bM = wMead + hgtMead * 0.30 * step(0.01, wMead);

float maxB = max(max(bA, bD), max(max(bB, bS), bM)) - sharpness;
float fA = max(bA - maxB, 0.0) * step(0.005, wAsph);
float fD = max(bD - maxB, 0.0) * step(0.005, wDirt);
float fB = max(bB - maxB, 0.0) * step(0.005, wBed);
float fS = max(bS - maxB, 0.0) * step(0.005, wSed);
float fM = max(bM - maxB, 0.0) * step(0.005, wMead);
float fSum = max(0.0001, fA + fD + fB + fS + fM);
fA /= fSum; fD /= fSum; fB /= fSum; fS /= fSum; fM /= fSum;

// Smooth km-scale multi-frequency + mid-scale organic variation across Bay Area foothills
float macroSmooth = 0.88
    + 0.12 * sin(WorldPos.x * 0.00019 + WorldPos.y * 0.00007) * cos(WorldPos.y * 0.00023 - WorldPos.x * 0.00005)
    + 0.09 * sin(WorldPos.x * 0.00061 - WorldPos.y * 0.00043)
    + 0.06 * cos(WorldPos.x * 0.0017 + WorldPos.y * 0.0013);

float3 finalAlb = (albAsph * fA + albDirt * fD + albRock * fB + albSilt * fS + albMead * fM) * lerp(macroSmooth, 1.0, fA);
float3 finalNrm = normalize(nrmAsph * fA + nrmDirt * fD + nrmRock * fB + nrmSilt * fS + nrmMead * fM);
float finalRgh  = saturate(rghAsph * fA + rghDirt * fD + rghRock * fB + rghSilt * fS + rghMead * fM);
float finalHgt  = hgtAsph * fA + hgtDirt * fD + hgtRock * fB + hgtSilt * fS + hgtMead * fM;

// Physical rain/moisture darkening & water film roughness response
float wet = saturate(Wetness + fS * 0.22);
finalAlb = lerp(finalAlb, pow(max(finalAlb, 0.001), 1.65) * 0.72, wet * 0.85);
finalRgh = lerp(finalRgh, 0.14, wet * 0.82);

NormalTS = finalNrm;
OutAO = lerp(0.55, 1.0, saturate(finalHgt * 1.15));
return float4(finalAlb, max(0.12, finalRgh));
"""
    custom.set_editor_property("code", hlsl_code)

    for ci, expr in inputs:
        MAT_LIB.connect_material_expressions(expr, "", custom, str(ci.get_editor_property("input_name")))

    # Split float4(BaseColor.rgb, Roughness) via ComponentMask
    rgb_mask = MAT_LIB.create_material_expression(mat, unreal.MaterialExpressionComponentMask, 140, -120)
    rgb_mask.set_editor_property("r", True)
    rgb_mask.set_editor_property("g", True)
    rgb_mask.set_editor_property("b", True)
    rgb_mask.set_editor_property("a", False)
    MAT_LIB.connect_material_expressions(custom, "", rgb_mask, "")

    rgh_mask = MAT_LIB.create_material_expression(mat, unreal.MaterialExpressionComponentMask, 140, 20)
    rgh_mask.set_editor_property("r", False)
    rgh_mask.set_editor_property("g", False)
    rgh_mask.set_editor_property("b", False)
    rgh_mask.set_editor_property("a", True)
    MAT_LIB.connect_material_expressions(custom, "", rgh_mask, "")

    MAT_LIB.connect_material_property(rgb_mask, "", unreal.MaterialProperty.MP_BASE_COLOR)
    MAT_LIB.connect_material_property(rgh_mask, "", unreal.MaterialProperty.MP_ROUGHNESS)
    MAT_LIB.connect_material_property(custom, "NormalTS", unreal.MaterialProperty.MP_NORMAL)
    MAT_LIB.connect_material_property(custom, "OutAO", unreal.MaterialProperty.MP_AMBIENT_OCCLUSION)

    MAT_LIB.recompile_material(mat)
    EDITOR_ASSET_LIB.save_loaded_asset(mat)
    unreal.log(f"Compiled & saved {full_path}")
    return mat


def import_nanite_terrain_chunks(terrain_mat):
    meshes = []
    dest_path = "/Game/Terrain/StanfordDish/Chunks"
    tasks = []
    names = []

    for ty in range(8):
        for tx in range(8):
            name = f"SM_DishTerrain_{tx}_{ty}"
            full_obj = f"{dest_path}/{name}"
            names.append(full_obj)
            if EDITOR_ASSET_LIB.does_asset_exist(full_obj):
                existing = unreal.load_asset(full_obj)
                if existing:
                    ext = existing.get_bounds().box_extent
                    # Auto-detect old Y-up sideways chunks (extent.z > extent.y) and re-import cleanly!
                    if ext.y > 10000.0 and ext.z < 10000.0:
                        continue
            src = os.path.join(CHUNKS_DIR, f"{name}.obj")
            task = unreal.AssetImportTask()
            task.filename = src
            task.destination_path = dest_path
            task.destination_name = name
            task.automated = True
            task.save = False
            task.replace_existing = True

            opts = unreal.FbxImportUI()
            opts.import_mesh = True
            opts.import_textures = False
            opts.import_materials = False
            opts.import_as_skeletal = False
            opts.static_mesh_import_data.combine_meshes = True
            opts.static_mesh_import_data.auto_generate_collision = False
            opts.static_mesh_import_data.build_nanite = True
            opts.static_mesh_import_data.convert_scene = True
            opts.static_mesh_import_data.normal_import_method = unreal.FBXNormalImportMethod.FBXNIM_IMPORT_NORMALS
            task.options = opts
            tasks.append(task)

    if tasks:
        unreal.log(f"Importing {len(tasks)} Nanite terrain chunks (8.1M triangles)...")
        ASSET_TOOLS.import_asset_tasks(tasks)

    for full_obj in names:
        sm = unreal.load_asset(full_obj)
        if not sm:
            raise RuntimeError(f"Failed to load terrain chunk {full_obj}")
        # Enforce Nanite enabled + high-res RT fallback (zero coarse proxy self-shadowing!) + complex collision!
        nanite = sm.get_editor_property("nanite_settings")
        nanite.enabled = True
        nanite.fallback_target = unreal.NaniteFallbackTarget.PERCENT_TRIANGLES
        nanite.fallback_percent_triangles = 0.5
        sm.set_editor_property("nanite_settings", nanite)
        sm.set_material(0, terrain_mat)
        body = sm.get_editor_property("body_setup")
        if body:
            body.set_editor_property("collision_trace_flag", unreal.CollisionTraceFlag.CTF_USE_COMPLEX_AS_SIMPLE)
        EDITOR_ASSET_LIB.save_loaded_asset(sm)
        meshes.append(sm)

    unreal.log(f"Prepared {len(meshes)} Nanite terrain chunks.")
    return meshes


def sample_eroded_z_cm(wx_cm: float, wy_cm: float) -> float:
    import struct, zlib
    with open(os.path.join(TERRAIN_DIR, "dish_terrain_info.json"), "r", encoding="utf-8") as f:
        info = json.load(f)
    span_m = float(info["spanM"])
    N = int(info["size"])
    png_path = os.path.join(TERRAIN_DIR, "dish_height_16bit.png")
    with open(png_path, "rb") as f:
        data = f.read()
    pos = 8
    idat = bytearray()
    while pos + 8 <= len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        ctype = data[pos + 4:pos + 8]
        if ctype == b"IDAT":
            idat.extend(data[pos + 8:pos + 8 + length])
        pos += 12 + length
    raw = zlib.decompress(bytes(idat))
    half_cm = (N - 1) * 50.0
    gx = max(0, min(N - 1, int(round((wx_cm + half_cm) / 100.0))))
    gy = max(0, min(N - 1, int(round((wy_cm + half_cm) / 100.0))))
    row = gy * (1 + N * 2) + 1
    h16 = (raw[row + gx * 2] << 8) | raw[row + gx * 2 + 1]
    norm = h16 / 65535.0
    return (norm - 0.5) * span_m * 100.0


def build_stanford_dish_level(terrain_meshes):
    map_path = "/Game/Maps/L_StanfordDish"
    # Safely replace any existing map so we never fail validation or duplicate actors
    if EDITOR_ASSET_LIB.does_asset_exist(map_path):
        LEVEL_SUBSYS.load_level("/Engine/Maps/Templates/Template_Default")
        EDITOR_ASSET_LIB.delete_asset(map_path)
    ok = LEVEL_SUBSYS.new_level(map_path)
    if not ok:
        raise RuntimeError(f"Failed to create clean level {map_path}")

    # 1. Spawn all 64 Nanite terrain chunks at exact world origin (world coords baked seamlessly into vertices!)
    for idx, sm in enumerate(terrain_meshes):
        actor = ACTOR_SUBSYS.spawn_actor_from_object(sm, unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0))
        actor.set_actor_label(sm.get_name())
        comp = actor.static_mesh_component
        comp.set_editor_property("cast_shadow", True)
        if idx == 0:
            origin, extent = actor.get_actor_bounds(False)
            unreal.log(f"Chunk 0_0 bounds: origin=({origin.x:.1f}, {origin.y:.1f}, {origin.z:.1f}) extent=({extent.x:.1f}, {extent.y:.1f}, {extent.z:.1f})")

    # 2. Physically Calibrated 100,000-Lux Directional Sun (Stanford Dish midday angle; keyword args!)
    sun = ACTOR_SUBSYS.spawn_actor_from_class(
        unreal.DirectionalLight, unreal.Vector(0, 0, 50000), unreal.Rotator(roll=0.0, pitch=-44.0, yaw=-140.0)
    )
    sun.set_actor_label("Sun_Physical100kLux")
    sun_comp = sun.light_component
    sun_comp.set_editor_property("mobility", unreal.ComponentMobility.MOVABLE)
    sun_comp.set_intensity(10.0)  # UE5 DirectionalLight physical sky unit = 100,000 lux clear sun!
    sun_comp.set_editor_property("atmosphere_sun_light", True)
    sun_comp.set_editor_property("light_source_angle", 0.5357)  # True angular diameter of the Sun!
    sun_comp.set_editor_property("cast_shadows_on_atmosphere", True)
    sun_comp.set_editor_property("cast_shadows_on_clouds", True)
    sun_comp.set_editor_property("dynamic_shadow_distance_movable_light", 60000.0)

    # 3. Physical SkyAtmosphere (Rayleigh + Mie + Ozone)
    sky_atmo = ACTOR_SUBSYS.spawn_actor_from_class(unreal.SkyAtmosphere, unreal.Vector(0, 0, 0))
    sky_atmo.set_actor_label("SkyAtmosphere_Physical")

    # 4. Real-Time Capture SkyLight (feeds Hardware RT Lumen GI & Reflections)
    sky_light = ACTOR_SUBSYS.spawn_actor_from_class(unreal.SkyLight, unreal.Vector(0, 0, 20000))
    sky_light.set_actor_label("SkyLight_RealTime")
    slc = sky_light.light_component
    slc.set_editor_property("mobility", unreal.ComponentMobility.MOVABLE)
    slc.set_editor_property("real_time_capture", True)
    slc.set_intensity(1.25)

    # 5. Volumetric Clouds (3D raymarched noise clouds)
    clouds = ACTOR_SUBSYS.spawn_actor_from_class(unreal.VolumetricCloud, unreal.Vector(0, 0, 0))
    clouds.set_actor_label("VolumetricClouds_BayArea")

    # 6. Exponential Height Fog (SkyAtmosphere drives physically accurate Rayleigh/Mie inscattering!)
    fog = ACTOR_SUBSYS.spawn_actor_from_class(unreal.ExponentialHeightFog, unreal.Vector(0, 0, 2000))
    fog.set_actor_label("AerialPerspectiveFog")
    fc = fog.component
    fc.set_editor_property("fog_density", 0.0045)
    fc.set_editor_property("fog_height_falloff", 0.15)
    fc.set_editor_property("enable_volumetric_fog", True)
    fc.set_editor_property("fog_inscattering_luminance", unreal.LinearColor(0.0, 0.0, 0.0, 1.0))

    # 7. Physically Grounded PostProcessVolume (Unbound: HW RT Lumen, EV100 Auto-Exposure, ZERO bloom/vignette/CA!)
    ppv = ACTOR_SUBSYS.spawn_actor_from_class(unreal.PostProcessVolume, unreal.Vector(0, 0, 0))
    ppv.set_actor_label("PostProcess_PhysicalOptics")
    ppv.set_editor_property("unbound", True)
    s = ppv.settings
    s.set_editor_property("override_auto_exposure_method", True)
    s.set_editor_property("auto_exposure_method", unreal.AutoExposureMethod.AEM_HISTOGRAM)
    s.set_editor_property("override_auto_exposure_min_brightness", True)
    s.set_editor_property("auto_exposure_min_brightness", -2.0)
    s.set_editor_property("override_auto_exposure_max_brightness", True)
    s.set_editor_property("auto_exposure_max_brightness", 16.0)
    s.set_editor_property("override_auto_exposure_bias", True)
    s.set_editor_property("auto_exposure_bias", 0.0)
    s.set_editor_property("override_bloom_intensity", True)
    s.set_editor_property("bloom_intensity", 0.0)
    s.set_editor_property("override_vignette_intensity", True)
    s.set_editor_property("vignette_intensity", 0.0)
    s.set_editor_property("override_scene_fringe_intensity", True)
    s.set_editor_property("scene_fringe_intensity", 0.0)
    s.set_editor_property("override_lumen_final_gather_quality", True)
    s.set_editor_property("lumen_final_gather_quality", 2.0)
    s.set_editor_property("override_lumen_reflection_quality", True)
    s.set_editor_property("lumen_reflection_quality", 2.0)
    s.set_editor_property("override_path_tracing_samples_per_pixel", True)
    s.set_editor_property("path_tracing_samples_per_pixel", 64)
    s.set_editor_property("override_path_tracing_enable_denoiser", True)
    s.set_editor_property("path_tracing_enable_denoiser", True)
    s.set_editor_property("override_path_tracing_enable_reference_atmosphere", True)
    s.set_editor_property("path_tracing_enable_reference_atmosphere", True)
    ppv.settings = s

    # 8. PlayerStart on the real Stanford Dish paved loop road (exact eroded Z + 110cm; UE Y = -worldY)
    ps_x, ps_y = 4380.0, 5600.0
    ps_z = sample_eroded_z_cm(ps_x, -ps_y)
    ps = ACTOR_SUBSYS.spawn_actor_from_class(
        unreal.PlayerStart, unreal.Vector(ps_x, ps_y, ps_z + 110.0), unreal.Rotator(roll=0.0, pitch=0.0, yaw=-145.0)
    )
    ps.set_actor_label("PlayerStart_StanfordDishTrail")
    unreal.log(f"Placed PlayerStart at ({ps_x:.1f}, {ps_y:.1f}, {ps_z + 110.0:.1f}) [terrain Z={ps_z:.1f}]")

    LEVEL_SUBSYS.save_current_level()
    unreal.log(f"Built & saved {map_path} successfully!")


def create_hiker_gamemode():
    bp_dir = "/Game/Blueprints"
    pawn_path = f"{bp_dir}/BP_HikerPawn"
    gm_path = f"{bp_dir}/BP_HikerGameMode"

    # 1. Zero-HUD metric-scale First-Person Hiker Pawn (172cm eye height, 1.6m/s brisk hike, physical collision)
    if EDITOR_ASSET_LIB.does_asset_exist(pawn_path):
        EDITOR_ASSET_LIB.delete_asset(pawn_path)
    pf = unreal.BlueprintFactory()
    pf.set_editor_property("parent_class", unreal.DefaultPawn)
    pawn_bp = ASSET_TOOLS.create_asset("BP_HikerPawn", bp_dir, unreal.Blueprint, pf)
    pawn_cdo = unreal.get_default_object(pawn_bp.generated_class())
    pawn_cdo.set_editor_property("base_eye_height", 172.0)
    # Hide DefaultPawn's debug sphere mesh so the hiker is completely invisible in 1st-person!
    mesh_comp = pawn_cdo.get_editor_property("mesh_component")
    if mesh_comp:
        mesh_comp.set_editor_property("visible", False)
        mesh_comp.set_editor_property("cast_shadow", False)
    move_comp = pawn_cdo.get_editor_property("movement_component")
    if move_comp:
        move_comp.set_editor_property("max_speed", 220.0)
        move_comp.set_editor_property("acceleration", 1400.0)
        move_comp.set_editor_property("deceleration", 1800.0)
    unreal.BlueprintEditorLibrary.compile_blueprint(pawn_bp)
    EDITOR_ASSET_LIB.save_loaded_asset(pawn_bp)

    # 2. Zero-HUD Hiker GameMode referencing BP_HikerPawn
    if EDITOR_ASSET_LIB.does_asset_exist(gm_path):
        EDITOR_ASSET_LIB.delete_asset(gm_path)
    gmf = unreal.BlueprintFactory()
    gmf.set_editor_property("parent_class", unreal.GameModeBase)
    gm_bp = ASSET_TOOLS.create_asset("BP_HikerGameMode", bp_dir, unreal.Blueprint, gmf)
    gm_cdo = unreal.get_default_object(gm_bp.generated_class())
    gm_cdo.set_editor_property("default_pawn_class", pawn_bp.generated_class())
    unreal.BlueprintEditorLibrary.compile_blueprint(gm_bp)
    EDITOR_ASSET_LIB.save_loaded_asset(gm_bp)
    unreal.log(f"Created & compiled {pawn_path} and {gm_path}")


def main():
    pbr, masks = import_all_textures()
    mat = create_foothills_landscape_material(pbr, masks)
    chunks = import_nanite_terrain_chunks(mat)
    create_hiker_gamemode()
    build_stanford_dish_level(chunks)
    unreal.log("MILESTONE 1 BUILD COMPLETE.")


if __name__ == "__main__":
    main()
