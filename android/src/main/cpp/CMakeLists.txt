cmake_minimum_required(VERSION 3.13)
project(aetherpush_mldsa65 LANGUAGES C)

add_library(aetherpush_mldsa65 SHARED aether_mldsa65_jni.c)

target_include_directories(aetherpush_mldsa65 PRIVATE
    "${CMAKE_CURRENT_LIST_DIR}/../../../../native/mldsa-native/mldsa")

target_compile_options(aetherpush_mldsa65 PRIVATE
    -Os -std=c99 -Wall -Wextra -fvisibility=hidden -ffunction-sections -fdata-sections)

target_link_options(aetherpush_mldsa65 PRIVATE
    -Wl,--gc-sections -Wl,-z,max-page-size=16384)
