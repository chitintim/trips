/** Profile's time zone choice: a chosen zone is kept by hand; '' goes back to following the device. */
export function buildZoneUpdate(value: string, device: string) {
  return value ? { time_zone: value, time_zone_manual: true } : { time_zone: device, time_zone_manual: false }
}
