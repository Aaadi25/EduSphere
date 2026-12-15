import { z } from "zod";
export const loginSchema = z.object({ email: z.string().email("Enter a valid email"), password: z.string().min(1, "Password is required") });
export const registerSchema = z.object({ name: z.string().min(2, "At least 2 characters").max(100), email: z.string().email("Enter a valid email"), password: z.string().min(8, "At least 8 characters").max(100) });
export const courseSchema = z.object({ title: z.string().trim().min(3, "At least 3 characters").max(200), description: z.string().max(5000), category: z.string().min(2).max(50), priceCents: z.coerce.number().int().min(0).max(1000000) });
export const submissionSchema = z.object({ textAnswer: z.string().trim().min(1, "Write your answer").max(20000) });
export type LoginInput = z.infer<typeof loginSchema>;
