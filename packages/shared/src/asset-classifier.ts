/**
 * Release 资产文件名分类器(依据 V1_IMPLEMENTATION_PLAN.md §19.4)。
 *
 * 依据文件名(不含路径)推断 platform / arch,作为默认分类;
 * 后台可人工覆盖(admin override)。纯函数,便于 web/admin 复用与单测。
 */

export type AssetPlatform = 'windows' | 'macos' | 'linux' | 'other';
export type AssetArch = 'x64' | 'x86' | 'arm64' | 'universal' | 'other';

export interface AssetClassification {
  platform: AssetPlatform;
  arch: AssetArch;
}

// 边界用「非字母数字」而不是 \b:因为 \b 把 `_` 视为单词字符,
// 会导致 `linux_amd64`、`x86_64` 这类下划线分隔的 token 匹配失败。
// 例如 `x86_64` 的前后是 `-` / `.` / `_`,均非 [a-z0-9]。
const PLATFORM_RULES: ReadonlyArray<readonly [AssetPlatform, RegExp]> = [
  [
    'windows',
    /(?:(?:^|[^a-z0-9])(?:windows|win32|win64|win)(?=$|[^a-z0-9]))|\.(?:exe|msi)$/i,
  ],
  [
    'macos',
    /(?:(?:^|[^a-z0-9])(?:macos|darwin|osx|mac)(?=$|[^a-z0-9]))|\.(?:dmg|pkg|app)$/i,
  ],
  [
    'linux',
    /(?:(?:^|[^a-z0-9])(?:linux|ubuntu|debian|fedora|centos)(?=$|[^a-z0-9]))|\.(?:deb|rpm|appimage|snap)$/i,
  ],
];

// 顺序重要:x64 必须先于 x86,否则 `x86_64` 会被 `x86` 抢先匹配。
const ARCH_RULES: ReadonlyArray<readonly [AssetArch, RegExp]> = [
  ['arm64', /(?:^|[^a-z0-9])(?:arm64|aarch64)(?=$|[^a-z0-9])/i],
  ['universal', /(?:^|[^a-z0-9])(?:universal|fat)(?=$|[^a-z0-9])/i],
  ['x64', /(?:^|[^a-z0-9])(?:x64|x86_64|amd64|x86-64|win64)(?=$|[^a-z0-9])/i],
  ['x86', /(?:^|[^a-z0-9])(?:x86|i386|i686|win32)(?=$|[^a-z0-9])/i],
];

function firstMatch<T extends string>(
  rules: ReadonlyArray<readonly [T, RegExp]>,
  name: string,
  fallback: T,
): T {
  for (const [value, re] of rules) {
    if (re.test(name)) return value;
  }
  return fallback;
}

/** 从(可能的)路径提取文件名,并忽略大小写做启发式分类。 */
export function classifyAsset(filename: string): AssetClassification {
  const name = filename.split(/[\\/]/).pop() ?? '';
  return {
    platform: firstMatch(PLATFORM_RULES, name, 'other'),
    arch: firstMatch(ARCH_RULES, name, 'other'),
  };
}

// 归档/源码类后缀:跨平台,不应被任何「平台/架构」筛选隐藏。
const PORTABLE_EXT =
  /\.(?:zip|7z|tar|tar\.gz|tgz|tar\.xz|txz|tar\.bz2|tbz2?|tar\.zst)$/i;
const SOURCE_HINT =
  /(?:^|[^a-z0-9])(?:source|src|snapshot)(?:$|[^a-z0-9])/i;

/** 判断资产是否为「跨平台/源码」包(归档或源码 tarball),筛选时应始终保留。 */
export function isPortableAsset(filename: string): boolean {
  const name = filename.split(/[\\/]/).pop() ?? '';
  return PORTABLE_EXT.test(name) || SOURCE_HINT.test(name);
}
