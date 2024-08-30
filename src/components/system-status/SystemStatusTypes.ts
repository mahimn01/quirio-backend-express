import * as os from 'os';

export type INodeJsMemoryUsage = NodeJS.MemoryUsage;

export type INodeJsCpuUsage = NodeJS.CpuUsage;

export type INodeJsCpuInfo = os.CpuInfo;

export interface ISystemMemory {
	total: number;
	free: number;
	percentFree: number;
}

export type INodeJsNetworkInterfaceInfo = os.NetworkInterfaceInfo;

export interface IServerTimeResponse {
	date: Date;
	utc: Date;
}

export type INodeJsProcessVersions = NodeJS.ProcessVersions;

export type INodeJsProcessEnv = NodeJS.ProcessEnv;

export interface IProcessInfoResponse {
	procCpu: INodeJsCpuUsage;
	memUsage: INodeJsMemoryUsage;
	env: INodeJsProcessEnv;
	pid: number;
	uptime: number;
	applicationVersion: string;
	nodeDependencyVersions: INodeJsProcessVersions;
}

export type IUserInfo = os.UserInfo<string>;

export interface IOsInformation {
	platform: string;
	version: string;
	totalMemory: number;
	uptime: number;
}

export interface ISystemInfoResponse {
	cpus: INodeJsCpuInfo[];
	network: NodeJS.Dict<INodeJsNetworkInterfaceInfo[]>;
	os: IOsInformation;
	currentUser: IUserInfo;
}

export interface IResourceUsageResponse {
	processMemory: INodeJsMemoryUsage;
	systemMemory: ISystemMemory;
	processCpu: INodeJsCpuUsage;
	systemCpu: INodeJsCpuInfo[];
}
