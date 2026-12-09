import os
import stat
import zipfile

FIXED_DATE = (1980, 1, 1, 0, 0, 0)
HERE = os.path.dirname(os.path.abspath(__file__))


def symlink(archive, name, target):
    info = zipfile.ZipInfo(name, FIXED_DATE)
    info.create_system = 3
    info.external_attr = (stat.S_IFLNK | 0o777) << 16
    archive.writestr(info, target)


def regular(archive, name, content):
    info = zipfile.ZipInfo(name, FIXED_DATE)
    info.create_system = 3
    info.external_attr = (stat.S_IFREG | 0o644) << 16
    archive.writestr(info, content)


def write(name, entries):
    with zipfile.ZipFile(os.path.join(HERE, name), "w") as archive:
        for kind, entry_name, value in entries:
            if kind == "link":
                symlink(archive, entry_name, value)
            else:
                regular(archive, entry_name, value)


write("chain.zip", [
    ("link", "p", "q/.."),
    ("link", "q", "."),
    ("file", "p/escaped.txt", "written through the symlink chain\n"),
    ("file", "CodePush/main.jsbundle", "bundle\n"),
])

write("deep.zip", [
    ("link", "a", "b/.."),
    ("link", "b", "c/.."),
    ("link", "c", "."),
    ("file", "a/two-up.txt", "two levels up\n"),
    ("file", "CodePush/main.jsbundle", "x\n"),
])

write("direct.zip", [
    ("link", "up", ".."),
    ("file", "up/escaped-direct.txt", "written through a direct parent link\n"),
    ("file", "CodePush/main.jsbundle", "bundle\n"),
])

write("bundle-first.zip", [
    ("file", "CodePush/main.jsbundle", "bundle\n"),
    ("link", "p", "q/.."),
    ("link", "q", "."),
    ("file", "p/escaped.txt", "written through the symlink chain after the bundle\n"),
])
