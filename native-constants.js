function nativeConstants(NativeCodePush) {
  if (!NativeCodePush) {
    return {};
  }
  if (typeof NativeCodePush.getConstants === "function") {
    return NativeCodePush.getConstants() || {};
  }
  return NativeCodePush;
}

module.exports = nativeConstants;
