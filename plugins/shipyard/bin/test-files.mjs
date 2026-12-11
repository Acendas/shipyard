/**
 * What a test file is, by its path: one reader for the review pack, the
 * review rounds and the tester's brief (a leaf: it imports nothing).
 * A path in a test folder, or named like a test in the common languages.
 */
export const TEST_RE = /(^|[\\/])(tests?|__tests__|spec|specs)([\\/]|$)|\.(test|spec)\.[a-z]+$|_test\.(go|py|rb|kt|java|rs|c)$|(^|[\\/])test_[^\\/]+$/i;
/** `CartTest.kt`, `CartTests.swift`: case matters, or `Latest.kt` would be a test. */
const CLASS_TEST_RE = /Tests?\.(kt|java|cs|swift)$/;

export function isTestFile(p) {
  const s = String(p ?? "");
  return TEST_RE.test(s) || CLASS_TEST_RE.test(s);
}
