// Keep a single version sequence for every APK signed with the release key.
export function androidVersion(version, run = '0') {
  if (!/^\d+\.\d+\.\d+$/.test(version) || !/^(0|[1-9]\d*)$/.test(run)) {
    throw new Error('Expected a numeric version and GitHub run number')
  }
  const code = 100000 + Number(run)
  if (code > 2100000000) throw new Error('Android versionCode out of range')
  return { code, name: run === '0' ? version : version + '-build.' + run }
}

function replaceRequired(text, pattern, replacement) {
  if (!pattern.test(text)) throw new Error('Missing native version field ' + pattern)
  return text.replaceAll(pattern, replacement)
}

export function androidGradle(text, version, run) {
  const { code, name } = androidVersion(version, run)
  text = replaceRequired(text, /\bversionCode \d+\b/g, 'versionCode ' + code)
  return replaceRequired(text, /\bversionName "[^"]*"/g, 'versionName "' + name + '"')
}

export function iosProject(text, version) {
  return replaceRequired(text, /\bMARKETING_VERSION = [\d.]+;/g, 'MARKETING_VERSION = ' + version + ';')
}
