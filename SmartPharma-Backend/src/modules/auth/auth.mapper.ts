import type { User } from "../../db/schema/users";
import type { SafeUser } from "../../types/auth.types";

export function toSafeUser(user: User): SafeUser {
    const { passwordHash: _passwordHash, ...safeUser } = user;
    return safeUser;
}
