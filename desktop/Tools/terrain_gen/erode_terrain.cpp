// Native C++20 Geological Hydraulic + Thermal Micro-Erosion & Watershed Simulator
// Input: Real 2017x2017 USGS/AWS Stanford Dish LiDAR Float32 DEM + Stanford Dish Loop GPS
// Output: 16-bit UE5 Landscape Heightmap + 5 normalized 8-bit Geological Weightmaps
#define _CRT_SECURE_NO_WARNINGS
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>

namespace fs = std::filesystem;

static constexpr int N = 2017;

// ---------------- Minimal CRC32 + Adler32 + Stored-Deflate PNG Writer (8-bit & 16-bit Gray) ----------------
static uint32_t crc32_calc(const uint8_t* data, size_t len) {
    static uint32_t table[256];
    static bool init = false;
    if (!init) {
        for (uint32_t i = 0; i < 256; ++i) {
            uint32_t c = i;
            for (int k = 0; k < 8; ++k) c = (c & 1) ? (0xEDB88320u ^ (c >> 1)) : (c >> 1);
            table[i] = c;
        }
        init = true;
    }
    uint32_t c = 0xFFFFFFFFu;
    for (size_t i = 0; i < len; ++i) c = table[(c ^ data[i]) & 0xFF] ^ (c >> 8);
    return c ^ 0xFFFFFFFFu;
}

static uint32_t adler32_calc(const uint8_t* data, size_t len) {
    uint32_t a = 1, b = 0;
    for (size_t i = 0; i < len; ++i) {
        a = (a + data[i]) % 65521;
        b = (b + a) % 65521;
    }
    return (b << 16) | a;
}

static void push_be32(std::vector<uint8_t>& out, uint32_t v) {
    out.push_back((v >> 24) & 0xFF);
    out.push_back((v >> 16) & 0xFF);
    out.push_back((v >> 8) & 0xFF);
    out.push_back(v & 0xFF);
}

static void write_chunk(std::vector<uint8_t>& out, const char type[4], const std::vector<uint8_t>& payload) {
    push_be32(out, static_cast<uint32_t>(payload.size()));
    size_t start = out.size();
    out.insert(out.end(), type, type + 4);
    out.insert(out.end(), payload.begin(), payload.end());
    uint32_t crc = crc32_calc(out.data() + start, out.size() - start);
    push_be32(out, crc);
}

static void save_png_gray(const std::string& path, int w, int h, int bitDepth, const std::vector<uint8_t>& rawScanlines) {
    // Wrap rawScanlines (each row prefixed with filter byte 0) in valid Zlib uncompressed stored blocks
    std::vector<uint8_t> zlib;
    zlib.reserve(rawScanlines.size() + rawScanlines.size() / 60000 * 5 + 16);
    zlib.push_back(0x78);
    zlib.push_back(0x01);

    size_t pos = 0;
    const size_t total = rawScanlines.size();
    while (pos < total) {
        size_t chunk = std::min<size_t>(65535, total - pos);
        bool last = (pos + chunk >= total);
        zlib.push_back(last ? 0x01 : 0x00);
        uint16_t len = static_cast<uint16_t>(chunk);
        uint16_t nlen = ~len;
        zlib.push_back(len & 0xFF);
        zlib.push_back((len >> 8) & 0xFF);
        zlib.push_back(nlen & 0xFF);
        zlib.push_back((nlen >> 8) & 0xFF);
        zlib.insert(zlib.end(), rawScanlines.begin() + pos, rawScanlines.begin() + pos + chunk);
        pos += chunk;
    }
    push_be32(zlib, adler32_calc(rawScanlines.data(), rawScanlines.size()));

    std::vector<uint8_t> png = {0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A};
    std::vector<uint8_t> ihdr;
    push_be32(ihdr, w);
    push_be32(ihdr, h);
    ihdr.push_back(static_cast<uint8_t>(bitDepth));
    ihdr.push_back(0); // Grayscale
    ihdr.push_back(0);
    ihdr.push_back(0);
    ihdr.push_back(0);
    write_chunk(png, "IHDR", ihdr);
    write_chunk(png, "IDAT", zlib);
    write_chunk(png, "IEND", {});

    std::ofstream f(path, std::ios::binary);
    f.write(reinterpret_cast<const char*>(png.data()), png.size());
}

// ---------------- Fast Deterministic Hash & 2D Gradient Noise ----------------
static inline float hash2(int x, int y, uint32_t seed) {
    uint32_t h = static_cast<uint32_t>(x) * 374761393u + static_cast<uint32_t>(y) * 668265263u + seed * 1442695041u;
    h = (h ^ (h >> 13)) * 1274126177u;
    return ((h ^ (h >> 16)) & 0xFFFFFFu) / 16777216.0f;
}

static float vnoise(float x, float y, uint32_t seed) {
    int xi = static_cast<int>(std::floor(x));
    int yi = static_cast<int>(std::floor(y));
    float xf = x - xi;
    float yf = y - yi;
    float u = xf * xf * (3.0f - 2.0f * xf);
    float v = yf * yf * (3.0f - 2.0f * yf);
    float a = hash2(xi, yi, seed);
    float b = hash2(xi + 1, yi, seed);
    float c = hash2(xi, yi + 1, seed);
    float d = hash2(xi + 1, yi + 1, seed);
    return (a * (1.0f - u) + b * u) * (1.0f - v) + (c * (1.0f - u) + d * u) * v;
}

static float fbm(float x, float y, uint32_t seed, int octaves = 4) {
    float val = 0.0f, amp = 0.5f, freq = 1.0f, norm = 0.0f;
    for (int i = 0; i < octaves; ++i) {
        val += vnoise(x * freq, y * freq, seed + i * 79) * amp;
        norm += amp;
        amp *= 0.5f;
        freq *= 2.07f;
    }
    return (val / norm) * 2.0f - 1.0f;
}

struct Vec2 { float x, y; };

static float dist_to_segment(float px, float py, Vec2 a, Vec2 b, float& outT) {
    float abx = b.x - a.x, aby = b.y - a.y;
    float lenSq = abx * abx + aby * aby;
    float t = (lenSq > 1e-6f) ? ((px - a.x) * abx + (py - a.y) * aby) / lenSq : 0.0f;
    t = std::max(0.0f, std::min(1.0f, t));
    outT = t;
    float cx = a.x + abx * t;
    float cy = a.y + aby * t;
    return std::hypot(px - cx, py - cy);
}

int main(int argc, char** argv) {
    fs::path rawPath = (argc >= 2) ? fs::path(argv[1]) : fs::path("Generated/RawDownloads/stanford_dish_dem.f32");
    fs::path outDir = (argc >= 3) ? fs::path(argv[2]) : fs::path("Generated/Terrain");
    fs::create_directories(outDir);

    std::vector<float> H(N * N);
    {
        std::ifstream f(rawPath, std::ios::binary);
        if (!f) {
            std::cerr << "Failed to open DEM: " << rawPath.string() << "\n";
            return 1;
        }
        f.read(reinterpret_cast<char*>(H.data()), H.size() * sizeof(float));
    }

    std::cout << "Loaded 2017x2017 real USGS Stanford Dish LiDAR DEM.\n";

    // 1. Add fine-scale domain-warped geological micro-relief & subtle sedimentary strata (1m-15m scale)
    // Preserves the true Palo Alto ridges & valleys while removing 3m->1m bilinear smoothness!
    std::vector<float> Horig = H;
    for (int y = 0; y < N; ++y) {
        for (int x = 0; x < N; ++x) {
            float fx = x * 0.018f;
            float fy = y * 0.018f;
            float wx = fbm(fx, fy, 101, 3) * 1.4f;
            float wy = fbm(fx + 5.2f, fy + 1.3f, 202, 3) * 1.4f;
            float micro = fbm(fx * 2.4f + wx, fy * 2.4f + wy, 303, 4) * 0.55f;
            float strata = std::sin(H[y * N + x] * 0.65f + fbm(fx * 0.5f, fy * 0.5f, 404, 2) * 1.8f) * 0.14f;
            H[y * N + x] += micro + strata;
        }
    }

    // 2. Particle-Based Hydraulic Droplet Micro-Erosion (500,000 droplets!)
    std::vector<float> erosionAccum(N * N, 0.0f);
    std::vector<float> depositAccum(N * N, 0.0f);
    std::vector<float> flowAccum(N * N, 0.0f);

    std::cout << "Running 500,000-droplet hydraulic erosion simulation...\n";
    uint64_t rng = 0x9E3779B97F4A7C15ULL;
    auto nextFloat = [&]() -> float {
        rng ^= rng >> 12;
        rng ^= rng << 25;
        rng ^= rng >> 27;
        return ((rng * 2685821657736338717ULL) >> 40) / 16777216.0f;
    };

    const int droplets = 500000;
    const int maxSteps = 75;
    const float inertia = 0.08f;
    const float sedimentCapFactor = 3.2f;
    const float minSlope = 0.015f;
    const float erodeSpeed = 0.22f;
    const float depositSpeed = 0.28f;
    const float evaporateSpeed = 0.025f;
    const float gravity = 4.0f;

    for (int d = 0; d < droplets; ++d) {
        float px = 4.0f + nextFloat() * (N - 9);
        float py = 4.0f + nextFloat() * (N - 9);
        float dx = 0.0f, dy = 0.0f;
        float speed = 1.0f;
        float water = 1.0f;
        float sediment = 0.0f;

        for (int step = 0; step < maxSteps; ++step) {
            int ix = static_cast<int>(px);
            int iy = static_cast<int>(py);
            if (ix < 2 || iy < 2 || ix >= N - 3 || iy >= N - 3) break;

            float fx = px - ix;
            float fy = py - iy;
            int idx = iy * N + ix;

            float h00 = H[idx];
            float h10 = H[idx + 1];
            float h01 = H[idx + N];
            float h11 = H[idx + N + 1];

            float gx = (h10 - h00) * (1.0f - fy) + (h11 - h01) * fy;
            float gy = (h01 - h00) * (1.0f - fx) + (h11 - h10) * fx;

            dx = dx * inertia - gx * (1.0f - inertia);
            dy = dy * inertia - gy * (1.0f - inertia);
            float len = std::hypot(dx, dy);
            if (len < 1e-6f) break;
            dx /= len;
            dy /= len;

            float nx = px + dx;
            float ny = py + dy;
            if (nx < 2 || ny < 2 || nx >= N - 3 || ny >= N - 3) break;

            int nix = static_cast<int>(nx);
            int niy = static_cast<int>(ny);
            float nfx = nx - nix;
            float nfy = ny - niy;
            int nidx = niy * N + nix;
            float oldH = (h00 * (1.0f - fx) + h10 * fx) * (1.0f - fy) + (h01 * (1.0f - fx) + h11 * fx) * fy;
            float newH = (H[nidx] * (1.0f - nfx) + H[nidx + 1] * nfx) * (1.0f - nfy) +
                         (H[nidx + N] * (1.0f - nfx) + H[nidx + N + 1] * nfx) * nfy;
            float diffH = newH - oldH;

            flowAccum[idx] += water;

            float cap = std::max(-diffH, minSlope) * speed * water * sedimentCapFactor;
            if (sediment > cap || diffH > 0.0f) {
                float dep = (diffH > 0.0f) ? std::min(diffH, sediment) : (sediment - cap) * depositSpeed;
                sediment -= dep;
                H[idx] += dep * (1.0f - fx) * (1.0f - fy);
                H[idx + 1] += dep * fx * (1.0f - fy);
                H[idx + N] += dep * (1.0f - fx) * fy;
                H[idx + N + 1] += dep * fx * fy;
                depositAccum[idx] += dep;
            } else {
                float er = std::min((cap - sediment) * erodeSpeed, -diffH * 0.85f);
                er = std::min(er, 0.35f);
                sediment += er;
                // 3x3 smooth erosion brush to avoid single-pixel spikes
                const float wCenter = 0.44f, wCross = 0.10f, wDiag = 0.04f;
                H[idx] -= er * wCenter;
                H[idx - 1] -= er * wCross; H[idx + 1] -= er * wCross;
                H[idx - N] -= er * wCross; H[idx + N] -= er * wCross;
                H[idx - N - 1] -= er * wDiag; H[idx - N + 1] -= er * wDiag;
                H[idx + N - 1] -= er * wDiag; H[idx + N + 1] -= er * wDiag;
                erosionAccum[idx] += er;
            }

            speed = std::sqrt(std::max(0.01f, speed * speed + (-diffH) * gravity));
            water *= (1.0f - evaporateSpeed);
            px = nx;
            py = ny;
        }
    }

    // 3. Thermal Erosion & Talus Scree Relaxation (45 passes)
    std::cout << "Running thermal talus relaxation (45 passes)...\n";
    const float talusThreshold = 0.62f; // ~32 deg soil angle of repose (1m cell spacing)
    std::vector<float> delta(N * N, 0.0f);
    for (int iter = 0; iter < 45; ++iter) {
        std::fill(delta.begin(), delta.end(), 0.0f);
        for (int y = 1; y < N - 1; ++y) {
            for (int x = 1; x < N - 1; ++x) {
                int i = y * N + x;
                float hc = H[i];
                const int offs[4] = {-1, 1, -N, N};
                float maxDiff = 0.0f;
                float totalExcess = 0.0f;
                for (int k = 0; k < 4; ++k) {
                    float d = hc - H[i + offs[k]];
                    if (d > talusThreshold) {
                        totalExcess += (d - talusThreshold);
                        if (d > maxDiff) maxDiff = d;
                    }
                }
                if (totalExcess > 0.0f) {
                    float move = 0.35f * (maxDiff - talusThreshold);
                    for (int k = 0; k < 4; ++k) {
                        float d = hc - H[i + offs[k]];
                        if (d > talusThreshold) {
                            float amt = move * ((d - talusThreshold) / totalExcess);
                            delta[i] -= amt;
                            delta[i + offs[k]] += amt;
                            depositAccum[i + offs[k]] += amt * 0.6f;
                        }
                    }
                }
            }
        }
        for (size_t i = 0; i < H.size(); ++i) H[i] += delta[i];
    }

    // 4. Grade the real Surveyed Stanford Dish Loop Trail cleanly into the eroded hills
    // (Mapped onto our exact 2.017 km Stanford Dish LiDAR bbox!)
    const double minLat = 37.4085 - 0.00908, maxLat = 37.4085 + 0.00908;
    const double minLon = -122.1795 - 0.01142, maxLon = -122.1795 + 0.01142;
    const std::vector<std::pair<double, double>> dishGps = {
        {37.4090, -122.1790}, {37.4106, -122.1768}, {37.4126, -122.1755},
        {37.4145, -122.1762}, {37.4152, -122.1785}, {37.4144, -122.1815},
        {37.4124, -122.1842}, {37.4095, -122.1856}, {37.4066, -122.1845},
        {37.4048, -122.1818}, {37.4055, -122.1782}, {37.4072, -122.1774},
        {37.4090, -122.1790}
    };
    std::vector<Vec2> trailPts;
    for (auto& g : dishGps) {
        float gx = static_cast<float>((g.second - minLon) / (maxLon - minLon) * (N - 1));
        float gy = static_cast<float>((1.0 - (g.first - minLat) / (maxLat - minLat)) * (N - 1));
        trailPts.push_back({gx, gy});
    }
    // Densify with Catmull-Rom spline (~240 smooth segments along real Dish loop!)
    std::vector<Vec2> denseTrail;
    std::vector<float> denseH;
    int m = static_cast<int>(trailPts.size()) - 1;
    for (int i = 0; i < m; ++i) {
        Vec2 p0 = trailPts[(i - 1 + m) % m];
        Vec2 p1 = trailPts[i];
        Vec2 p2 = trailPts[(i + 1) % m];
        Vec2 p3 = trailPts[(i + 2) % m];
        for (int s = 0; s < 20; ++s) {
            float t = s / 20.0f;
            float t2 = t * t, t3 = t2 * t;
            float x = 0.5f * ((2*p1.x) + (-p0.x + p2.x)*t + (2*p0.x - 5*p1.x + 4*p2.x - p3.x)*t2 + (-p0.x + 3*p1.x - 3*p2.x + p3.x)*t3);
            float y = 0.5f * ((2*p1.y) + (-p0.y + p2.y)*t + (2*p0.y - 5*p1.y + 4*p2.y - p3.y)*t2 + (-p0.y + 3*p1.y - 3*p2.y + p3.y)*t3);
            denseTrail.push_back({x, y});
            int ix = std::max(0, std::min(N - 1, static_cast<int>(x)));
            int iy = std::max(0, std::min(N - 1, static_cast<int>(y)));
            denseH.push_back(H[iy * N + ix]);
        }
    }
    // Smooth longitudinal road elevation slightly so road grade is physically realistic
    std::vector<float> smoothTrailH = denseH;
    int dm = static_cast<int>(denseH.size());
    for (int pass = 0; pass < 6; ++pass) {
        for (int i = 0; i < dm; ++i) {
            smoothTrailH[i] = 0.25f * denseH[(i - 1 + dm) % dm] + 0.5f * denseH[i] + 0.25f * denseH[(i + 1) % dm];
        }
        denseH = smoothTrailH;
    }

    std::vector<float> trailAsphalt(N * N, 0.0f);
    std::vector<float> trailDirt(N * N, 0.0f);
    std::cout << "Grading Stanford Dish loop road & irregular cutbanks...\n";
    for (int y = 0; y < N; ++y) {
        for (int x = 0; x < N; ++x) {
            float bestD = 1e9f;
            float bestH = H[y * N + x];
            for (int i = 0; i < dm; ++i) {
                int j = (i + 1) % dm;
                float tSeg = 0.0f;
                float d = dist_to_segment(static_cast<float>(x), static_cast<float>(y), denseTrail[i], denseTrail[j], tSeg);
                if (d < bestD) {
                    bestD = d;
                    bestH = denseH[i] * (1.0f - tSeg) + denseH[j] * tSeg;
                }
            }
            if (bestD < 10.5f) {
                float edgeNoise = fbm(x * 0.14f, y * 0.14f, 707, 2) * 0.55f;
                float dEff = bestD + edgeNoise;
                int idx = y * N + x;
                // Grade roadbed flat cross-slope with natural cut-and-fill banks
                if (bestD < 9.0f) {
                    float u = std::max(0.0f, std::min(1.0f, (bestD - 2.4f) / 6.6f));
                    float sm = u * u * (3.0f - 2.0f * u);
                    H[idx] = bestH * (1.0f - sm) + H[idx] * sm;
                }
                if (dEff < 2.2f) {
                    trailAsphalt[idx] = 1.0f;
                } else if (dEff < 3.1f) {
                    float u = (dEff - 2.2f) / 0.9f;
                    trailAsphalt[idx] = 1.0f - u * u * (3.0f - 2.0f * u);
                    trailDirt[idx] = 1.0f - trailAsphalt[idx];
                } else if (dEff < 5.8f) {
                    float u = (dEff - 3.1f) / 2.7f;
                    trailDirt[idx] = (1.0f - u * u * (3.0f - 2.0f * u)) * 0.85f;
                }
            }
        }
    }

    // 5. Compute final height bounds & export 16-bit UE5 Heightmap + 5 normalized Geological Weightmaps
    float minH = 1e9f, maxH = -1e9f;
    for (float v : H) {
        if (v < minH) minH = v;
        if (v > maxH) maxH = v;
    }
    float spanH = std::max(1.0f, maxH - minH);
    std::cout << "Final eroded elevation range: " << minH << " m to " << maxH << " m (span " << spanH << " m)\n";

    std::vector<uint8_t> hScan(N * (1 + N * 2), 0);
    std::vector<uint8_t> mAsphalt(N * (1 + N), 0);
    std::vector<uint8_t> mDirt(N * (1 + N), 0);
    std::vector<uint8_t> mBedrock(N * (1 + N), 0);
    std::vector<uint8_t> mSediment(N * (1 + N), 0);
    std::vector<uint8_t> mMeadow(N * (1 + N), 0);

    for (int y = 0; y < N; ++y) {
        size_t hRow = static_cast<size_t>(y) * (1 + N * 2);
        size_t mRow = static_cast<size_t>(y) * (1 + N);
        hScan[hRow] = 0;
        mAsphalt[mRow] = mDirt[mRow] = mBedrock[mRow] = mSediment[mRow] = mMeadow[mRow] = 0;

        for (int x = 0; x < N; ++x) {
            int idx = y * N + x;
            float normH = std::max(0.0f, std::min(1.0f, (H[idx] - minH) / spanH));
            uint16_t h16 = static_cast<uint16_t>(std::round(normH * 65535.0f));
            hScan[hRow + 1 + x * 2] = (h16 >> 8) & 0xFF;
            hScan[hRow + 1 + x * 2 + 1] = h16 & 0xFF;

            // Slope & curvature for geological material layers
            int xm = std::max(0, x - 1), xp = std::min(N - 1, x + 1);
            int ym = std::max(0, y - 1), yp = std::min(N - 1, y + 1);
            float gx = (H[y * N + xp] - H[y * N + xm]) * 0.5f;
            float gy = (H[yp * N + x] - H[ym * N + x]) * 0.5f;
            float slope = std::hypot(gx, gy); // tan(angle)

            float wAsph = trailAsphalt[idx];
            float wBed = std::max(0.0f, std::min(1.0f, (slope - 0.36f) / 0.32f + erosionAccum[idx] * 0.35f));
            float wSed = std::max(0.0f, std::min(1.0f, depositAccum[idx] * 1.4f + std::log1p(flowAccum[idx]) * 0.14f));
            float wDirt = std::max(trailDirt[idx], std::max(0.0f, std::min(0.65f, (slope - 0.22f) * 1.4f + fbm(x * 0.025f, y * 0.025f, 808, 3) * 0.25f)));

            // Keep asphalt road clean on top, normalize remaining geological layers
            float rem = std::max(0.0f, 1.0f - wAsph);
            wBed *= rem;
            wSed *= rem * (1.0f - wBed * 0.7f);
            wDirt *= rem * (1.0f - wBed * 0.6f);
            float wMead = std::max(0.0f, rem - (wBed + wSed + wDirt));

            float sum = wAsph + wDirt + wBed + wSed + wMead;
            if (sum < 1e-5f) { wMead = 1.0f; sum = 1.0f; }

            auto toU8 = [&](float w) -> uint8_t {
                return static_cast<uint8_t>(std::max(0.0f, std::min(255.0f, std::round((w / sum) * 255.0f))));
            };
            mAsphalt[mRow + 1 + x] = toU8(wAsph);
            mDirt[mRow + 1 + x] = toU8(wDirt);
            mBedrock[mRow + 1 + x] = toU8(wBed);
            mSediment[mRow + 1 + x] = toU8(wSed);
            mMeadow[mRow + 1 + x] = toU8(wMead);
        }
    }

    save_png_gray((outDir / "dish_height_16bit.png").string(), N, N, 16, hScan);
    save_png_gray((outDir / "dish_mask_asphalt.png").string(), N, N, 8, mAsphalt);
    save_png_gray((outDir / "dish_mask_dirt.png").string(), N, N, 8, mDirt);
    save_png_gray((outDir / "dish_mask_bedrock.png").string(), N, N, 8, mBedrock);
    save_png_gray((outDir / "dish_mask_sediment.png").string(), N, N, 8, mSediment);
    save_png_gray((outDir / "dish_mask_meadow.png").string(), N, N, 8, mMeadow);

    // UE5 Landscape Z-scale formula: TotalHeightCm = 512.0 * ZScale => ZScale = (spanH * 100.0) / 512.0
    double ueZScale = (static_cast<double>(spanH) * 100.0) / 512.0;
    std::ofstream info(outDir / "dish_terrain_info.json");
    info << "{\n"
         << "  \"size\": " << N << ",\n"
         << "  \"minElevM\": " << minH << ",\n"
         << "  \"maxElevM\": " << maxH << ",\n"
         << "  \"spanM\": " << spanH << ",\n"
         << "  \"ueLandscapeScaleX\": 100.0,\n"
         << "  \"ueLandscapeScaleY\": 100.0,\n"
         << "  \"ueLandscapeScaleZ\": " << ueZScale << "\n"
         << "}\n";

    std::cout << "Exported 16-bit heightmap & 5 geological masks -> " << outDir.string() << "\n";
    std::cout << "UE5 Landscape ZScale = " << ueZScale << "\n";
    return 0;
}
