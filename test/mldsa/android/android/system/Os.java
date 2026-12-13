package android.system;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Map;

public final class Os {
    private Os() {
    }

    public static StructStat lstat(String path) throws ErrnoException {
        Path target = Paths.get(path);
        Map<String, Object> attributes;
        try {
            attributes = Files.readAttributes(target, "unix:mode,size", LinkOption.NOFOLLOW_LINKS);
        } catch (IOException e) {
            if (hasNonDirectoryAncestor(target)) {
                throw new ErrnoException("lstat", OsConstants.ENOTDIR);
            }
            throw new ErrnoException("lstat", e instanceof NoSuchFileException ? OsConstants.ENOENT : OsConstants.EIO);
        }
        return new StructStat((Integer) attributes.get("mode"), (Long) attributes.get("size"));
    }

    private static boolean hasNonDirectoryAncestor(Path target) {
        for (Path ancestor = target.toAbsolutePath().getParent(); ancestor != null; ancestor = ancestor.getParent()) {
            if (Files.exists(ancestor)) {
                return !Files.isDirectory(ancestor);
            }
        }
        return false;
    }
}
