The source code in this folder is taken from [https://github.com/ZipArchive/ZipArchive/tree/2.5.5/SSZipArchive](https://github.com/ZipArchive/ZipArchive/tree/2.5.5/SSZipArchive) which is [MIT licensed](https://github.com/ZipArchive/ZipArchive/blob/2.5.5/LICENSE.txt). `LICENSE.txt` is the upstream file.

`Package.swift` compiles this copy into apps that use Swift Package Manager. Apps that use CocoaPods get the newest 2.5.x `SSZipArchive` pod instead, so a ZipArchive fix reaches Swift Package Manager apps only when this copy is updated and the SDK is released.

To update it:

1. Replace the files here with the ones in the `SSZipArchive` folder and the `LICENSE.txt` of the new upstream tag, and change the tag in this file.
2. In `test/swift-package/vendored-zip-archive.mjs`, change the tag, the commit and the blob ids. Take the ids from `https://api.github.com/repos/ZipArchive/ZipArchive/git/trees/<commit>?recursive=1`, not from the copied files.
3. Compare the new tag's `Package.swift` with the `CodePushZipArchive` target in the SDK's `Package.swift`, and copy any new define or linked library.
4. Run `node --test test/swift-package/package-files.test.mjs`.