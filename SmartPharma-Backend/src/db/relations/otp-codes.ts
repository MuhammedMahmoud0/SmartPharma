import { relations } from "drizzle-orm";
import { otpCodes } from "../schema/otp-codes";
import { users } from "../schema/users";

export const otpCodesRelations = relations(otpCodes, ({ one }) => ({
    user: one(users, {
        fields: [otpCodes.userId],
        references: [users.id],
    }),
}));
