import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { DIST_TAGS_URL, latestFromDistTags, releaseWatchVerdict, sampleVersion } from "./react-native-release-watch.mjs";

const REQUEST_TIMEOUT_MS = 30_000;
const REQUEST_ATTEMPTS = 3;
const REQUEST_BACKOFF_MS = 5_000;

function readSamples(samplesDir) {
  return readdirSync(samplesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(samplesDir, entry.name, "package.json")))
    .map((entry) => sampleVersion(entry.name, JSON.parse(readFileSync(join(samplesDir, entry.name, "package.json"), "utf8"))));
}

async function fetchDistTags(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!response.ok) {
    throw new Error(`GET ${url} answered ${response.status}`);
  }
  return response.json();
}

async function readLatest(url) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return latestFromDistTags(await fetchDistTags(url));
    } catch (error) {
      if (attempt >= REQUEST_ATTEMPTS) {
        throw error;
      }
      console.log(`attempt ${attempt} of ${REQUEST_ATTEMPTS} failed: ${error.message}`);
      await new Promise((resolveDelay) => setTimeout(resolveDelay, REQUEST_BACKOFF_MS * attempt));
    }
  }
}

async function main() {
  const samples = readSamples(resolve("samples"));
  const latest = await readLatest(DIST_TAGS_URL);
  const verdict = releaseWatchVerdict({ latest, samples });

  console.log(`samples: ${samples.map((sample) => `${sample.sample}=${sample.text}`).join(", ")}`);
  console.log(verdict.reason);

  if (process.env.GITHUB_STEP_SUMMARY) {
    const heading = verdict.report ? "A newer React Native minor is on npm" : "No newer React Native minor";
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${heading}\n\n${verdict.reason}.\n`);
  }

  if (verdict.report) {
    console.log(`::error title=React Native ${verdict.latest} is not tested::${verdict.reason}. Add a sample on it to the CI matrix.`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.log(`::error title=React Native release watch failed::${error.message}`);
  process.exitCode = 2;
});
