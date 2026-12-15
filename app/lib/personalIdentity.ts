const deviceIdKey = "design-lab-device-id";

export function personalIdentityHeaders(): Record<string, string> {
  let id = window.localStorage.getItem(deviceIdKey);
  if (!id) {
    id = `device:${crypto.randomUUID()}`;
    window.localStorage.setItem(deviceIdKey, id);
  }
  document.cookie = `design_lab_device=${id}; Path=/; SameSite=Lax; Max-Age=31536000`;
  return {
    "x-design-lab-device-id": id,
  };
}
