// Generates an 8x8 grid of seamless crack-free OBJ terrain chunks (8.1M triangles total)
// from the eroded 2017x2017 16-bit Stanford Dish USGS LiDAR heightmap for UE 5.3 Nanite import.
// Uses global continuous normals across every chunk boundary so zero seams appear.
#define _CRT_SECURE_NO_WARNINGS
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>

namespace fs = std::filesystem;

static constexpr int N = 2017;
static constexpr int TILES = 8;
static constexpr int STEP = (N - 1) / TILES; // 252 cells -> 253x253 vertices per chunk

// Reads back our own uncompressed-stored 16-bit grayscale PNG (written by erode_terrain.cpp)
static bool load_our_16bit_png(const std::string& path, std::vector<uint16_t>& out) {
    std::ifstream f(path, std::ios::binary);
    if (!f) return false;
    std::vector<uint8_t> data((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
    if (data.size() < 32) return false;

    size_t pos = 8;
    std::vector<uint8_t> zlib;
    while (pos + 8 <= data.size()) {
        uint32_t len = (uint32_t(data[pos]) << 24) | (uint32_t(data[pos+1]) << 16) |
                       (uint32_t(data[pos+2]) << 8) | uint32_t(data[pos+3]);
        if (data[pos+4]=='I' && data[pos+5]=='D' && data[pos+6]=='A' && data[pos+7]=='T') {
            zlib.insert(zlib.end(), data.begin() + pos + 8, data.begin() + pos + 8 + len);
        }
        pos += 12 + len;
    }

    // Parse stored deflate blocks (skip 2-byte zlib header)
    std::vector<uint8_t> raw;
    raw.reserve(size_t(N) * (1 + N * 2));
    size_t zp = 2;
    while (zp + 5 <= zlib.size()) {
        uint8_t bfinal = zlib[zp] & 1;
        uint16_t blen = uint16_t(zlib[zp+1]) | (uint16_t(zlib[zp+2]) << 8);
        zp += 5;
        if (zp + blen > zlib.size()) break;
        raw.insert(raw.end(), zlib.begin() + zp, zlib.begin() + zp + blen);
        zp += blen;
        if (bfinal) break;
    }

    if (raw.size() < size_t(N) * (1 + N * 2)) return false;
    out.resize(size_t(N) * N);
    for (int y = 0; y < N; ++y) {
        size_t row = size_t(y) * (1 + N * 2) + 1;
        for (int x = 0; x < N; ++x) {
            out[size_t(y) * N + x] = (uint16_t(raw[row + x * 2]) << 8) | uint16_t(raw[row + x * 2 + 1]);
        }
    }
    return true;
}

int main(int argc, char** argv) {
    fs::path terrainDir = (argc >= 2) ? fs::path(argv[1]) : fs::path("Generated/Terrain");
    fs::path chunkDir = (argc >= 3) ? fs::path(argv[2]) : fs::path("Generated/NaniteChunks");
    fs::create_directories(chunkDir);

    std::vector<uint16_t> h16;
    if (!load_our_16bit_png((terrainDir / "dish_height_16bit.png").string(), h16)) {
        std::cerr << "Failed to load dish_height_16bit.png from " << terrainDir.string() << "\n";
        return 1;
    }

    // Parse spanM from dish_terrain_info.json
    double spanM = 122.123;
    {
        std::ifstream jf(terrainDir / "dish_terrain_info.json");
        std::string line;
        while (std::getline(jf, line)) {
            auto p = line.find("\"spanM\":");
            if (p != std::string::npos) {
                spanM = std::stod(line.substr(p + 8));
            }
        }
    }

    // Real metric height in UE centimeters (1m = 100cm), centered vertically around 0
    std::vector<float> Zcm(size_t(N) * N);
    for (size_t i = 0; i < h16.size(); ++i) {
        float norm = h16[i] / 65535.0f;
        Zcm[i] = static_cast<float>((norm - 0.5) * spanM * 100.0);
    }

    // Global continuous smooth normals (UE Z-up: X = East, Y = South, Z = Up)
    struct Vec3 { float x, y, z; };
    std::vector<Vec3> Norm(size_t(N) * N);
    for (int y = 0; y < N; ++y) {
        int ym = std::max(0, y - 1), yp = std::min(N - 1, y + 1);
        for (int x = 0; x < N; ++x) {
            int xm = std::max(0, x - 1), xp = std::min(N - 1, x + 1);
            float dzdx = (Zcm[size_t(y) * N + xp] - Zcm[size_t(y) * N + xm]) / ((xp - xm) * 100.0f);
            float dzdy = (Zcm[size_t(yp) * N + x] - Zcm[size_t(ym) * N + x]) / ((yp - ym) * 100.0f);
            float nx = -dzdx, ny = -dzdy, nz = 1.0f;
            float inv = 1.0f / std::sqrt(nx * nx + ny * ny + nz * nz);
            Norm[size_t(y) * N + x] = {nx * inv, ny * inv, nz * inv};
        }
    }

    const float halfWorldCm = (N - 1) * 50.0f; // 100,800 cm
    std::cout << "Writing 64 seamless Nanite OBJ chunks (8,128,512 triangles total)...\n";

    char buf[160];
    for (int ty = 0; ty < TILES; ++ty) {
        for (int tx = 0; tx < TILES; ++tx) {
            std::string fname = (chunkDir / ("SM_DishTerrain_" + std::to_string(tx) + "_" + std::to_string(ty) + ".obj")).string();
            std::ofstream out(fname, std::ios::binary);
            std::string content;
            content.reserve(10 * 1024 * 1024);

            const int x0 = tx * STEP;
            const int y0 = ty * STEP;
            const int W = STEP + 1; // 253

            // Native UE5 Z-up coordinates (UE 5.3 Interchange OBJ imports (x,y,z) verbatim -> UE (X=East, Y=South, Z=Up))
            for (int ly = 0; ly < W; ++ly) {
                int gy = y0 + ly;
                float worldY = gy * 100.0f - halfWorldCm;
                for (int lx = 0; lx < W; ++lx) {
                    int gx = x0 + lx;
                    float worldX = gx * 100.0f - halfWorldCm;
                    float worldZ = Zcm[size_t(gy) * N + gx];
                    int n = std::snprintf(buf, sizeof(buf), "v %.2f %.2f %.2f\n", worldX, worldY, worldZ);
                    content.append(buf, n);
                }
            }

            // Global [0..1] UVs matching our 2017x2017 geological masks
            for (int ly = 0; ly < W; ++ly) {
                int gy = y0 + ly;
                float v = 1.0f - static_cast<float>(gy) / (N - 1);
                for (int lx = 0; lx < W; ++lx) {
                    int gx = x0 + lx;
                    float u = static_cast<float>(gx) / (N - 1);
                    int n = std::snprintf(buf, sizeof(buf), "vt %.6f %.6f\n", u, v);
                    content.append(buf, n);
                }
            }

            // Shared smooth normals in native UE5 Z-up (pointing +Z upward!)
            for (int ly = 0; ly < W; ++ly) {
                int gy = y0 + ly;
                for (int lx = 0; lx < W; ++lx) {
                    int gx = x0 + lx;
                    const Vec3& nm = Norm[size_t(gy) * N + gx];
                    int n = std::snprintf(buf, sizeof(buf), "vn %.4f %.4f %.4f\n", nm.x, nm.y, nm.z);
                    content.append(buf, n);
                }
            }

            // Faces (CCW in Z-up RH -> CW front-facing +Z in UE5 LH after OBJ import)
            for (int ly = 0; ly < STEP; ++ly) {
                for (int lx = 0; lx < STEP; ++lx) {
                    int i0 = ly * W + lx + 1;
                    int i1 = i0 + 1;
                    int i2 = i0 + W;
                    int i3 = i2 + 1;
                    int n = std::snprintf(
                        buf, sizeof(buf),
                        "f %d/%d/%d %d/%d/%d %d/%d/%d\nf %d/%d/%d %d/%d/%d %d/%d/%d\n",
                        i0, i0, i0, i1, i1, i1, i2, i2, i2,
                        i1, i1, i1, i3, i3, i3, i2, i2, i2
                    );
                    content.append(buf, n);
                }
            }

            out.write(content.data(), content.size());
        }
    }

    std::cout << "Successfully wrote 64 seamless Nanite OBJ chunks to " << chunkDir.string() << "\n";
    return 0;
}
