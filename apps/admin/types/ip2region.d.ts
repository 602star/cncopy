/**
 * ip2region 的本地类型声明（该包未随附 @types）。
 * 仅声明我们实际用到的 API 子集。
 */
declare module 'ip2region' {
  export interface IP2RegionResult {
    country: string;
    province: string;
    city: string;
    isp: string;
  }

  export interface IP2RegionOpts {
    ipv4db?: string;
    ipv6db?: string;
    disableIpv6?: boolean;
  }

  export default class IP2Region {
    constructor(opts?: IP2RegionOpts);
    search(ipaddr: string): IP2RegionResult | null;
  }
}
