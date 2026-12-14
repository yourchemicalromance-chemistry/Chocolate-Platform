export function isCurrentDiscoveryRequest(requestVersion: number, currentVersion: number): boolean {
  return requestVersion === currentVersion;
}
