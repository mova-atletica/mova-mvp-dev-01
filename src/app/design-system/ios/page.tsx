import type { Metadata } from "next";
import IOSDesignSystemClient from "./IOSDesignSystemClient";

export const metadata: Metadata = {
  title: "iOS Design System — Mova Atlética",
  description:
    "The iOS design system for Mova Atlética: motion signatures, components, data visualization, and haptics from the production iPhone app.",
};

export default function IOSDesignSystemPage() {
  return <IOSDesignSystemClient />;
}
