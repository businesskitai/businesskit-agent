---
id: "cmd_inbox_otp"
name: "Extract OTP Code"
slash: "/otp"
description: "Search verification emails and extract the latest OTP/PIN code"
domain_tags: ["inbox"]
required_tools: ["inbox_tool_search_threads", "inbox_tool_extract_verification_code"]
---

# Extract OTP Code (`/otp`)

Find the latest verification email with `inbox_tool_search_threads`, then extract the numeric code via `inbox_tool_extract_verification_code`.
