import { toast } from "sonner";
import { describeProblem } from "@/api/problems";

export function toastProblem(error: unknown) {
  const problem = describeProblem(error);
  toast.error(problem.title, { description: problem.description });
}
