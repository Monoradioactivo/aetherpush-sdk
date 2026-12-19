import { join } from "node:path";
import { PACKAGE_ROOT } from "../mldsa/vendored.mjs";

export const ZIP_ARCHIVE_REPOSITORY = "https://github.com/ZipArchive/ZipArchive";
export const ZIP_ARCHIVE_TAG = "2.5.5";
export const ZIP_ARCHIVE_COMMIT = "79d4dc9729096c6ad83dd3cee2b9f354d1b4ab7b";

export const ZIP_ARCHIVE_PATH = "ios/CodePush/SSZipArchive";
export const ZIP_ARCHIVE_ROOT = join(PACKAGE_ROOT, ZIP_ARCHIVE_PATH);
export const ZIP_ARCHIVE_RECORD = "README.md";

export const ZIP_ARCHIVE_BLOBS = {
  "Info.plist": "d3de8eefb69556c5bf61c107232e095548dc387c",
  "LICENSE.txt": "1cc4a4a90b5712ac07f0b32a72a69aa43d79392b",
  "SSZipArchive.h": "778746445df496e8080a2ec01cfcb0a61247c72d",
  "SSZipArchive.m": "584fc221f53f84025fa630712ad86507bd5c9e7e",
  "SSZipCommon.h": "6c775734b615720ec94e721b45ff2f99217fbcc7",
  "Supporting Files/PrivacyInfo.xcprivacy": "276f7610da6dfb74f8c510d383df371f1047e05f",
  "include/ZipArchive.h": "e81fc9b6e7207e61a798af813ad6722dfdc463ec",
  "minizip/LICENSE": "3b6c4e142ebbd9ff28a627c38e509db0852dedff",
  "minizip/mz.h": "a085f24e7a9bcbcf297fb35797253eec0dd48215",
  "minizip/mz_compat.c": "9f251d576fe18f25b61c02d9cf9a27cf2b37256e",
  "minizip/mz_compat.h": "6192166f5e5d91d5bfac5f7ab3ce9e1f7fe53ca3",
  "minizip/mz_crypt.c": "86b97d9091ba735225b7dad525fc07184b4b840a",
  "minizip/mz_crypt.h": "de9ccd6690c8fa3875f3265e920cac4831182d26",
  "minizip/mz_crypt_apple.c": "6acab3e171cdb6db914e95eea860d26540bb915a",
  "minizip/mz_os.c": "afbbdb40ae4b4b95f25019f09e13fce16521cf34",
  "minizip/mz_os.h": "4505bc393974a00d297c88d9a10f324120726bae",
  "minizip/mz_os_posix.c": "980ffbf1eff349dfbc4401a763e1ea203eeef57e",
  "minizip/mz_strm.c": "35d4c62fdf5e0f6f7f996d066f54a0771d2b4389",
  "minizip/mz_strm.h": "5f88015d0ce1abe7510acfeeeff024a36371038f",
  "minizip/mz_strm_buf.c": "3081d537234e4b2a07c111582a7a82ce1e3f5185",
  "minizip/mz_strm_buf.h": "93eea268b6848ecd0bfae2cac7fa44cb28034c16",
  "minizip/mz_strm_mem.c": "9a78dc1bd308d3c35ec3689e98134cf7024d6afa",
  "minizip/mz_strm_mem.h": "22a12deaeb8448ea5f7e0b4c4b0fd3d5e4af8ee7",
  "minizip/mz_strm_os.h": "83d292b95a1fd4b199efa8eea3a90042df362979",
  "minizip/mz_strm_os_posix.c": "60ff502de762ec723f6058e5c4a6212252ef14d4",
  "minizip/mz_strm_pkcrypt.c": "1791b15ae679a0164f3b38b3afc823d0ee36488e",
  "minizip/mz_strm_pkcrypt.h": "1d6fb465c31f34f921e84b58a205741ccebff939",
  "minizip/mz_strm_split.c": "faf833fe0d7d3e261c0e2bc12b656da2d7793dbe",
  "minizip/mz_strm_split.h": "d03054b565c7c5bb19be5c5c4b6627476fd66d7e",
  "minizip/mz_strm_wzaes.c": "bf2deb76b8d60ec7d3f517e07a34c6511aa29796",
  "minizip/mz_strm_wzaes.h": "5163c80c8e3a32d66d45235621ae04c32af6bbda",
  "minizip/mz_strm_zlib.c": "b7ac4d1a6bf5a2c6d88ab1ec2556b7b275d507ae",
  "minizip/mz_strm_zlib.h": "4bdcdf813e4cdd9897ca78b0126aa385477b3317",
  "minizip/mz_zip.c": "e80550f0e33341f8bf542cf1951414cbfe4986e6",
  "minizip/mz_zip.h": "65be301af3f5d42d6a5416445ef3e8a0243ee64b",
  "minizip/mz_zip_rw.c": "05390cc6a704d7971fc3853544758660bdf08b2a",
  "minizip/mz_zip_rw.h": "195b50780fa9a23b7e87954d03fa89beb5de34aa",
};

export const ZIP_ARCHIVE_FILES = Object.keys(ZIP_ARCHIVE_BLOBS).sort();
