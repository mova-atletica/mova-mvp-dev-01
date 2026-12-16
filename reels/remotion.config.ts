import { Config } from "@remotion/cli/config";
import path from "path";

Config.setVideoImageFormat("jpeg");
Config.setOverwriteOutput(true);
const publicOverride = process.env.REMOTION_PUBLIC_DIR_OVERRIDE?.trim();
if (publicOverride) {
  // eslint-disable-next-line no-console
  console.log(`[remotion.config] publicDir override → ${publicOverride}`);
  Config.setPublicDir(publicOverride);
} else {
  Config.setPublicDir(path.join(__dirname, "public"));
}
