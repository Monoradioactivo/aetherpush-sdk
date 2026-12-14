Pod::Spec.new do |s|
  s.name = "TestReload"
  s.version = "1.0.0"
  s.summary = "Reloads JavaScript the way a library other than CodePush does, for the end-to-end tests."
  s.homepage = "https://github.com/Monoradioactivo/aetherpush-sdk"
  s.license = "MIT"
  s.author = "aetherpush"
  s.platforms = { :ios => "15.5" }
  s.source = { :path => "." }
  s.source_files = "*.{h,m}"

  if respond_to?(:install_modules_dependencies, true)
    install_modules_dependencies(s)
  else
    s.dependency "React-Core"
  end
end
