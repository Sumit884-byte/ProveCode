// ============================================================================
// Person 2: Plain-Code Bug-Injection Engine
// Deterministic, fast, non-AI code mutation using Tree-sitter
// ============================================================================

import { 
  GenerateBugRequest, 
  GenerateBugResponse, 
  TestCase, 
  BugRuleType, 
  SupportedLanguage 
} from "../contracts";

// Import Tree-sitter - in production, this would be @wasm-tree/sitter
// For Day 1, we implement a simplified parser that handles common patterns

export interface MutationCheck {
  allPassed: boolean;
  failingTestCase: { input: string; expectedOutput: string; actualOutput: string } | null;
}

/** Really runs a mutant. allPassed: true also means "not a usable bug" (e.g. it doesn't compile). */
export type MutationVerifier = (mutatedCode: string) => Promise<MutationCheck>;

/**
 * AST Bug-Injection Engine
 * Parses accepted code and applies deterministic single-line mutations
 * to create a logic bug that will cause a test case to fail.
 */
export class BugInjectionEngine {
  private language: SupportedLanguage;
  private testCases: TestCase[];

  private verifier?: MutationVerifier;

  /** Without a verifier, whether a mutant breaks a test is only simulated. */
  constructor(language: SupportedLanguage, testCases: TestCase[], verifier?: MutationVerifier) {
    this.language = language;
    this.testCases = testCases;
    this.verifier = verifier;
  }

  /**
   * Main entry point: parse code, apply mutation rules, validate against test cases
   */
  public async generateBug(
    acceptedCode: string,
    sessionId: string,
    problemId: string
  ): Promise<GenerateBugResponse> {
    // Parse the code into an AST
    const ast = this.parseCode(acceptedCode);
    if (!ast) {
      return {
        success: false,
        fallbackRequired: true
      };
    }

    // Try each mutation rule in order of probability
    const rules: BugRuleType[] = [
      "OFF_BY_ONE",
      "OPERATOR_FLIP",
      "RETURN_TAMPER",
      "LOOP_INIT_SHIFT",
      "BOUNDARY_NEGATION"
    ];

    for (const rule of rules) {
      const mutation = this.applyRule(rule, ast, acceptedCode);
      if (mutation && mutation.success) {
        // Verify the mutated code fails at least one test case
        const testResult = this.verifier
          ? await this.verifier(mutation.mutatedCode)
          : await this.testMutation(mutation.mutatedCode, this.testCases);
        if (!testResult.allPassed) {
          // Found a valid bug - return the mutation
          return {
            success: true,
            fallbackRequired: false,
            mutation: {
              mutatedCode: mutation.mutatedCode,
              brokenLine: mutation.brokenLine,
              originalLineText: mutation.originalLineText,
              mutatedLineText: mutation.mutatedLineText,
              ruleApplied: mutation.ruleApplied,
              failingTestCase: testResult.failingTestCase! as { input: string; expectedOutput: string; actualOutput: string }
            }
          };
        }
        // This mutation didn't break any test, try next rule
      }
    }

    // If no mutation produces a failing test, return fallback
    return {
      success: true,
      fallbackRequired: true
    };
  }

  /**
   * Parse code into a simplified AST structure
   * In production, this uses Tree-sitter WASM
   */
  private parseCode(code: string): any {
    // Simplified line-based parsing for Day 1
    // In production: await import('@wasm-tree/sitter'); return await parse(code, language)
    const lines = code.split('\n');
    return {
      lines,
      lineCount: lines.length,
      hasLoops: code.includes('for') || code.includes('while'),
      hasReturns: code.includes('return'),
      hasComparisons: code.includes('<') || code.includes('>') || code.includes('==')
    };
  }

  /**
   * Apply a specific mutation rule to the AST
   */
  private applyRule(
    rule: BugRuleType,
    ast: any,
    originalCode: string
  ): { success: boolean; mutatedCode: string; brokenLine: number; originalLineText: string; mutatedLineText: string; ruleApplied: BugRuleType } | null {
    const lines = originalCode.split('\n');
    
    let mutation: ReturnType<BugInjectionEngine["applyOffByOneMutation"]>;
    switch (rule) {
      case "OFF_BY_ONE": {
        mutation = this.applyOffByOneMutation(lines);
        break;
      }
      case "OPERATOR_FLIP": {
        mutation = this.applyOperatorFlipMutation(lines);
        break;
      }
      case "RETURN_TAMPER": {
        mutation = this.applyReturnTamperMutation(lines);
        break;
      }
      case "LOOP_INIT_SHIFT": {
        mutation = this.applyLoopInitShiftMutation(lines);
        break;
      }
      case "BOUNDARY_NEGATION": {
        mutation = this.applyBoundaryNegationMutation(lines);
        break;
      }
      default:
        return null;
    }

    // The rule helpers compute the mutated line but return the original
    // lines as mutatedCode; splice the mutated line in here.
    if (mutation) {
      const mutatedLines = [...lines];
      mutatedLines[mutation.brokenLine - 1] = mutation.mutatedLineText;
      mutation.mutatedCode = mutatedLines.join('\n');
    }
    return mutation;
  }

  /** OFF_BY_ONE: < to <=, len - 1 to len, i < n to i <= n */
  private applyOffByOneMutation(lines: string[]): { success: boolean; mutatedCode: string; brokenLine: number; originalLineText: string; mutatedLineText: string; ruleApplied: BugRuleType } | null {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      
      // Pattern 1: Loop condition < to <=
      if (line.includes('i <') || line.includes('j <') || line.includes('k <') || /^\s*[a-z]\s*<\s*/.test(line)) {
        const mutated = line.replace(/< /g, '<=');
        if (mutated !== line) {
          return {
            success: true,
            mutatedCode: lines.join('\n'),
            brokenLine: i + 1, // 1-indexed
            originalLineText: line,
            mutatedLineText: mutated,
            ruleApplied: "OFF_BY_ONE"
          };
        }
      }

      // Pattern 2: len - 1 to len (off-by-one in array access)
      if (line.includes('arr.length - 1') || line.includes('.length - 1')) {
        const mutated = line.replace('- 1', '');
        if (mutated !== line) {
          return {
            success: true,
            mutatedCode: lines.join('\n'),
            brokenLine: i + 1,
            originalLineText: line,
            mutatedLineText: mutated,
            ruleApplied: "OFF_BY_ONE"
          };
        }
      }

      // Pattern 3: Array index off-by-one
      if (line.includes('arr[i]') && line.includes('arr.length')) {
        // Could mutate the index or the length check
      }
    }
    return null;
  }

  /** OPERATOR_FLIP: && to ||, + to -, min to max */
  private applyOperatorFlipMutation(lines: string[]): { success: boolean; mutatedCode: string; brokenLine: number; originalLineText: string; mutatedLineText: string; ruleApplied: BugRuleType } | null {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      
      // Pattern 1: && to ||
      if (line.includes('&&')) {
        const mutated = line.replace(/&&/g, '||');
        if (mutated !== line) {
          return {
            success: true,
            mutatedCode: lines.join('\n'),
            brokenLine: i + 1,
            originalLineText: line,
            mutatedLineText: mutated,
            ruleApplied: "OPERATOR_FLIP"
          };
        }
      }

      // Pattern 2: + to -
      if (line.match(/\b\+/) && !line.includes('++')) {
        const mutated = line.replace(/\\+/g, '-');
        if (mutated !== line) {
          return {
            success: true,
            mutatedCode: lines.join('\n'),
            brokenLine: i + 1,
            originalLineText: line,
            mutatedLineText: mutated,
            ruleApplied: "OPERATOR_FLIP"
          };
        }
      }

      // Pattern 3: min to max, and max to min
      if (line.includes('min(') || line.includes('max(')) {
        const mutated = line.includes('min(') ? line.replace('min(', 'max(') : line.replace('max(', 'min(');
        if (mutated !== line) {
          return {
            success: true,
            mutatedCode: lines.join('\n'),
            brokenLine: i + 1,
            originalLineText: line,
            mutatedLineText: mutated,
            ruleApplied: "OPERATOR_FLIP"
          };
        }
      }

      // Pattern 4: flip a comparison outside loop headers (a > b to a < b)
      if (!/^\s*(for|while)\b/.test(line)) {
        const mutated = line.replace(/ ([<>]) /, (_m, op) => (op === '>' ? ' < ' : ' > '));
        if (mutated !== line) {
          return {
            success: true,
            mutatedCode: lines.join('\n'),
            brokenLine: i + 1,
            originalLineText: line,
            mutatedLineText: mutated,
            ruleApplied: "OPERATOR_FLIP"
          };
        }
      }
    }
    return null;
  }

  /** RETURN_TAMPER: return true to return false */
  private applyReturnTamperMutation(lines: string[]): { success: boolean; mutatedCode: string; brokenLine: number; originalLineText: string; mutatedLineText: string; ruleApplied: BugRuleType } | null {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      
      // Pattern 1: return true to return false
      if (line.trim() === 'return true') {
        const mutated = line.replace('return true', 'return false');
        return {
          success: true,
          mutatedCode: lines.join('\n'),
          brokenLine: i + 1,
          originalLineText: line,
          mutatedLineText: mutated,
          ruleApplied: "RETURN_TAMPER"
        };
      }

      // Pattern 2: return false to return true
      if (line.trim() === 'return false') {
        const mutated = line.replace('return false', 'return true');
        return {
          success: true,
          mutatedCode: lines.join('\n'),
          brokenLine: i + 1,
          originalLineText: line,
          mutatedLineText: mutated,
          ruleApplied: "RETURN_TAMPER"
        };
      }
    }
    return null;
  }

  /** LOOP_INIT_SHIFT: i = 0 to i = 1 */
  private applyLoopInitShiftMutation(lines: string[]): { success: boolean; mutatedCode: string; brokenLine: number; originalLineText: string; mutatedLineText: string; ruleApplied: BugRuleType } | null {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      
      // Pattern 1: Loop initialization i = 0 to i = 1
      const initMatch = line.match(/^\s*(\w+)\s*=\s*0\s*$/);
      if (initMatch) {
        const mutated = line.replace('= 0', '= 1');
        return {
          success: true,
          mutatedCode: lines.join('\n'),
          brokenLine: i + 1,
          originalLineText: line,
          mutatedLineText: mutated,
          ruleApplied: "LOOP_INIT_SHIFT"
        };
      }
    }
    return null;
  }

  /** BOUNDARY_NEGATION: if (x) to if (!x) */
  private applyBoundaryNegationMutation(lines: string[]): { success: boolean; mutatedCode: string; brokenLine: number; originalLineText: string; mutatedLineText: string; ruleApplied: BugRuleType } | null {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      
      // Pattern 1: if (x) to if (!x)
      const ifMatch = line.match(/^\s*if\s*\(\s*([^)]+)\s*\)\s*$/);
      if (ifMatch) {
        const mutated = line.replace(`if (${ifMatch[1]})`, `if (!${ifMatch[1]})`);
        return {
          success: true,
          mutatedCode: lines.join('\n'),
          brokenLine: i + 1,
          originalLineText: line,
          mutatedLineText: mutated,
          ruleApplied: "BOUNDARY_NEGATION"
        };
      }
    }
    return null;
  }

  /**
   * Test the mutated code against all test cases
   * In production, this would execute code in a sandbox (Judge0, Docker, etc.)
   */
  private async testMutation(
    mutatedCode: string,
    testCases: TestCase[]
  ): Promise<{ allPassed: boolean; failingTestCase: { input: string; expectedOutput: string; actualOutput: string } | null }> {
    // For Day 1, we use a simple simulation
    // In production, execute mutatedCode with test case inputs and check outputs
    
    // Simulate: most off-by-one mutations will fail, operator flips will fail, etc.
    const simulatedFailures: Array<{ input: string; expectedOutput: string; actualOutput: string }> = [];
    
    for (const tc of testCases) {
      // Simple simulation - assume mutation causes failure for most cases
      const actualOutput = this.simulateExecution(mutatedCode, tc.input);
      if (actualOutput !== tc.expectedOutput) {
        simulatedFailures.push({
          input: tc.input,
          expectedOutput: tc.expectedOutput,
          actualOutput
        });
      }
    }

    // If at least one test case failed, we have a valid bug
    if (simulatedFailures.length > 0) {
      return {
        allPassed: false,
        failingTestCase: simulatedFailures[0]
      };
    }

    // All tests passed, this mutation is invalid
    return {
      allPassed: true,
      failingTestCase: null
    };
  }

  /** Simple simulation of code execution for Day 1 */
  private simulateExecution(code: string, input: string): string {
    // Very basic simulation - just return a likely wrong output
    // In production, this would use actual code execution
    
    // For off-by-one scenarios, might return first element or undefined
    if (code.includes('<=') || code.includes('i = 1') || code.includes('!(')) {
      return 'simulated_wrong';
    }
    
    // For return tampering
    if (code.includes('return false') || code.includes('return true')) {
      return 'simulated_wrong';
    }
    
    return 'default_output';
  }
}

// ============================================================================
// Example Usage
// ============================================================================

/**
 * Example: Generate a bug for a find-max function
 */
export async function exampleUsage(): Promise<void> {
  const testCases: TestCase[] = [
    {
      id: "tc-1",
      input: "[1, 5, 3, 9, 2]",
      expectedOutput: "9"
    },
    {
      id: "tc-2",
      input: "[-3, -1, -7, -2]",
      expectedOutput: "-1"
    },
    {
      id: "tc-3",
      input: "[42]",
      expectedOutput: "42"
    }
  ];

  const engine = new BugInjectionEngine("typescript", testCases);
  const request: GenerateBugRequest = {
    sessionId: "session-001",
    problemId: "prob-001",
    language: "typescript",
    acceptedCode: `function findMax(arr: number[]): number {
  let max = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > max) {
      max = arr[i];
    }
  }
  return max;
}`,
    testCases
  };

  const response = await engine.generateBug(
    request.acceptedCode,
    request.sessionId,
    request.problemId
  );

  console.log('Bug Generation Response:', response);
  
  if (response.mutation) {
    console.log('Mutated line:', response.mutation.brokenLine);
    console.log('Rule applied:', response.mutation.ruleApplied);
    console.log('Failing test case:', response.mutation.failingTestCase);
  } else if (response.fallbackRequired) {
    console.log('No valid mutation found - would trigger BossRound');
  }
}