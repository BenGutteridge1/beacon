import tseslint from "typescript-eslint";
import obsidianmd from "eslint-plugin-obsidianmd";

export default tseslint.config(
	{ ignores: ["node_modules/**", "main.js", ".test-build/**", "tests/**", "*.mjs"] },
	...obsidianmd.configs.recommended,
	{
		files: ["src/**/*.ts"],
		languageOptions: { parser: tseslint.parser, parserOptions: { project: "./tsconfig.json" } },
		rules: {
			"obsidianmd/no-unsupported-api": ["error", { minAppVersion: "1.5.7" }],
			// The community review flags these (obsidianmd/prefer-create-el), but the local
			// rule doesn't always fire, so catch them directly.
			"no-restricted-syntax": ["error", {
				selector: "CallExpression[callee.property.name=/^(createElement|createElementNS|createDocumentFragment|createTextNode)$/]",
				message: "Use Obsidian's createEl / createDiv / createSpan / createFragment helpers.",
			}],
		},
	},
);
