import { setFrontendTokenLifespan } from "./e2e/helpers";

export default async function globalTeardown() {
  await setFrontendTokenLifespan(null);
}
