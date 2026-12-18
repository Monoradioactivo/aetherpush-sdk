const STABLE_VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

export const DIST_TAGS_URL = "https://registry.npmjs.org/-/package/react-native/dist-tags";

export function parseStableVersion(version) {
  const match = STABLE_VERSION.exec(String(version).trim());
  if (!match) {
    return null;
  }
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), text: match[0] };
}

export function latestFromDistTags(tags) {
  const latest = tags?.latest;
  if (typeof latest !== "string" || latest.trim() === "") {
    throw new Error(`npm dist-tags carry no latest version: ${JSON.stringify(tags ?? null)}`);
  }
  return latest;
}

export function sampleVersion(sample, manifest) {
  const pinned = manifest?.dependencies?.["react-native"];
  const version = parseStableVersion(pinned ?? "");
  if (!version) {
    throw new Error(`${sample} must pin react-native to an exact stable version, found ${JSON.stringify(pinned ?? null)}`);
  }
  return { sample, ...version };
}

export function compareMinor(left, right) {
  return left.major - right.major || left.minor - right.minor;
}

export function newestSample(samples) {
  if (samples.length === 0) {
    throw new Error("no sample pins react-native");
  }
  return samples.reduce((newest, candidate) =>
    compareMinor(candidate, newest) > 0 || (compareMinor(candidate, newest) === 0 && candidate.patch > newest.patch)
      ? candidate
      : newest,
  );
}

export function releaseWatchVerdict({ latest, samples }) {
  const newest = newestSample(samples);
  const published = parseStableVersion(latest ?? "");
  if (!published) {
    return { report: false, newest, reason: `npm latest ${JSON.stringify(latest ?? null)} is not a stable version` };
  }
  if (compareMinor(published, newest) > 0) {
    return {
      report: true,
      newest,
      latest: published.text,
      reason: `React Native ${published.text} is on npm; the newest sample, ${newest.sample}, pins ${newest.text}`,
    };
  }
  return {
    report: false,
    newest,
    latest: published.text,
    reason: `npm latest ${published.text} is not a newer minor than ${newest.sample} (${newest.text})`,
  };
}
