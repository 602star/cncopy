/**
 * Release 资产文件名分类器(依据 V1_IMPLEMENTATION_PLAN.md §19.4)。
 *
 * 依据文件名(不含路径)推断 platform / arch,作为默认分类;
 * 后台可人工覆盖(admin override)。纯函数,便于 web/admin 复用与单测。
 */

export type AssetPlatform = 'windows' | 'macos' | 'linux' | 'android' | 'other';
export type AssetArch = 'x64' | 'x86' | 'arm64' | 'arm32' | 'universal' | 'other';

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
  [
    'android',
    /\.apk$/i,
  ],
];

// 顺序重要:x64 必须先于 x86,否则 `x86_64` 会被 `x86` 抢先匹配。
// arm64 先于 arm32,避免 `arm64` 被 arm32 规则命中。
const ARCH_RULES: ReadonlyArray<readonly [AssetArch, RegExp]> = [
  ['arm64', /(?:^|[^a-z0-9])(?:arm64|aarch64)(?=$|[^a-z0-9])/i],
  // armeabi(-v7a)/armv5~7 为 32 位 ARM(Android/Linux);arm32 为显式标记。
  ['arm32', /(?:^|[^a-z0-9])(?:armeabi|armv[5-7]|arm32)(?=$|[^a-z0-9])/i],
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

// 非下载资产:部署配置(docker-compose*.yml / *.env)、说明(readme/changelog)、
// 校验文件(checksums/sha256/sig)等,不应出现在下载列表。同步时据此过滤。
const NON_DOWNLOADABLE_EXT =
  /\.(?:ya?ml|env|md|txt|sha256|sha512|asc|sig)$/i;

/** 判断资产是否为可下载的软件安装包/二进制(非配置文件、非说明、非校验)。 */
export function isDownloadableAsset(filename: string): boolean {
  const name = filename.split(/[\\/]/).pop() ?? '';
  return !NON_DOWNLOADABLE_EXT.test(name);
}
