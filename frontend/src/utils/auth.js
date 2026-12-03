// Who is logged in, and where staff should land.

export const STAFF_ROLES = ["admin", "receptionist", "housekeeping"];

export function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem("user"));
  } catch {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    return null;
  }
}

// Any staff member (admin, receptionist or housekeeping)
export function isStaff(user) {
  return STAFF_ROLES.includes(user?.role);
}

export function isAdmin(user) {
  return user?.role === "admin";
}

// First page of the staff area for this user
export function staffHome(user) {
  if (isAdmin(user)) return "/admin";
  if (user?.role === "housekeeping") return "/admin/housekeeping";
  return "/admin/room-board";
}
