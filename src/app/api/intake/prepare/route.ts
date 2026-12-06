import { receiveIntake } from "@/features/foundation/intake";

export function POST(request: Request) {
  return receiveIntake(request, "prepare");
}
