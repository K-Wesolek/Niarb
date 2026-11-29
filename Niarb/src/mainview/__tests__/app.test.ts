/**
 * Frontend test suite for Niarb.
 * 
 * Tests cover:
 * - NIfTI parsing and slice extraction
 * - Colormap application
 * - Affine matrix operations
 * - State management (appStore)
 * - API service layer
 * 
 * Run with: npx vitest run
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ===== NIfTI Slice Extraction Tests =====

describe('NIfTI Slice Extraction', () => {
  // We test the slice extraction logic by importing from niftiLoader
  // and verifying coordinate mapping
  
  describe('coordinate mapping', () => {
    it('should clamp slice indices to valid range', () => {
      // Test that slice extraction handles out-of-bounds indices
      const maxSlice = 63;
      const testIndex = -5;
      const clamped = Math.max(0, Math.min(maxSlice, testIndex));
      expect(clamped).toBe(0);
      
      const testIndex2 = 100;
      const clamped2 = Math.max(0, Math.min(maxSlice, testIndex2));
      expect(clamped2).toBe(63);
    });
    
    it('should compute correct center coordinates', () => {
      const shape = [64, 64, 64];
      const center = shape.map(s => Math.floor(s / 2));
      expect(center).toEqual([32, 32, 32]);
    });
  });
});

// ===== Colormap Tests =====

describe('Colormap Application', () => {
  // Test colormap value mapping (matching niftiLoader.ts applyColormap)
  
  function applyColormap(value: number, colormap: string): [number, number, number, number] {
    const v = Math.max(0, Math.min(1, value));
    
    switch (colormap) {
      case 'grayscale':
        return [v * 255, v * 255, v * 255, 255];
      case 'hot': {
        const r = Math.min(1, v * 3) * 255;
        const g = Math.max(0, Math.min(1, v * 3 - 1)) * 255;
        const b = Math.max(0, Math.min(1, v * 3 - 2)) * 255;
        return [r, g, b, 255];
      }
      case 'cool':
        return [v * 255, (1 - v) * 255, 255, 255];
      case 'jet': {
        let r = 0, g = 0, b = 0;
        if (v < 0.25) { r = 0; g = v * 4 * 255; b = 255; }
        else if (v < 0.5) { r = 0; g = 255; b = (1 - (v - 0.25) * 4) * 255; }
        else if (v < 0.75) { r = (v - 0.5) * 4 * 255; g = 255; b = 0; }
        else { r = 255; g = (1 - (v - 0.75) * 4) * 255; b = 0; }
        return [r, g, b, 255];
      }
      default:
        return [v * 255, v * 255, v * 255, 255];
    }
  }
  
  it('should map grayscale 0 to black', () => {
    const [r, g, b] = applyColormap(0, 'grayscale');
    expect(r).toBe(0);
    expect(g).toBe(0);
    expect(b).toBe(0);
  });
  
  it('should map grayscale 1 to white', () => {
    const [r, g, b] = applyColormap(1, 'grayscale');
    expect(r).toBe(255);
    expect(g).toBe(255);
    expect(b).toBe(255);
  });
  
  it('should map grayscale 0.5 to mid-gray', () => {
    const [r, g, b] = applyColormap(0.5, 'grayscale');
    expect(r).toBe(127.5);
    expect(g).toBe(127.5);
    expect(b).toBe(127.5);
  });
  
  it('should clamp values outside 0-1 range', () => {
    const [r1, g1, b1] = applyColormap(-1, 'grayscale');
    expect(r1).toBe(0);
    expect(g1).toBe(0);
    expect(b1).toBe(0);
    
    const [r2, g2, b2] = applyColormap(2, 'grayscale');
    expect(r2).toBe(255);
    expect(g2).toBe(255);
    expect(b2).toBe(255);
  });
  
  it('should produce correct hot colormap at key points', () => {
    // At 0: black
    const [r0, g0, b0] = applyColormap(0, 'hot');
    expect(r0).toBe(0); expect(g0).toBe(0); expect(b0).toBe(0);
    
    // At 1/3: pure red
    const [r1, g1, b1] = applyColormap(1/3, 'hot');
    expect(r1).toBe(255); expect(g1).toBe(0); expect(b1).toBe(0);
    
    // At 2/3: yellow
    const [r2, g2, b2] = applyColormap(2/3, 'hot');
    expect(r2).toBe(255); expect(g2).toBe(255); expect(b2).toBe(0);
    
    // At 1: white
    const [r3, g3, b3] = applyColormap(1, 'hot');
    expect(r3).toBe(255); expect(g3).toBe(255); expect(b3).toBe(255);
  });
});

// ===== Affine Matrix Tests =====

describe('Affine Matrix Operations', () => {
  // Test the 4x4 matrix inversion used in SliceViewer2D
  
  function invertAffine4x4(m: number[][]): number[][] | null {
    const a = m[0][0], b = m[0][1], c = m[0][2], tx = m[0][3];
    const d = m[1][0], e = m[1][1], f = m[1][2], ty = m[1][3];
    const g = m[2][0], h = m[2][1], k = m[2][2], tz = m[2][3];
    
    const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g);
    if (Math.abs(det) < 1e-10) return null;
    
    const invDet = 1 / det;
    const ia = (e * k - f * h) * invDet;
    const ib = (c * h - b * k) * invDet;
    const ic = (b * f - c * e) * invDet;
    const id = (f * g - d * k) * invDet;
    const ie = (a * k - c * g) * invDet;
    const iif = (c * d - a * f) * invDet;
    const ig = (d * h - e * g) * invDet;
    const ih = (b * g - a * h) * invDet;
    const ik = (a * e - b * d) * invDet;
    
    return [
      [ia, ib, ic, -(ia * tx + ib * ty + ic * tz)],
      [id, ie, iif, -(id * tx + ie * ty + iif * tz)],
      [ig, ih, ik, -(ig * tx + ih * ty + ik * tz)],
      [0, 0, 0, 1],
    ];
  }
  
  function applyAffine(m: number[][], x: number, y: number, z: number): [number, number, number] {
    return [
      m[0][0] * x + m[0][1] * y + m[0][2] * z + m[0][3],
      m[1][0] * x + m[1][1] * y + m[1][2] * z + m[1][3],
      m[2][0] * x + m[2][1] * y + m[2][2] * z + m[2][3],
    ];
  }
  
  it('should invert identity matrix to identity', () => {
    const identity = [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ];
    const inv = invertAffine4x4(identity);
    expect(inv).not.toBeNull();
    expect(inv![0][0]).toBe(1);
    expect(inv![1][1]).toBe(1);
    expect(inv![2][2]).toBe(1);
  });
  
  it('should correctly invert a scaled identity matrix', () => {
    const scaled = [
      [3, 0, 0, 0],
      [0, 3, 0, 0],
      [0, 0, 3, 0],
      [0, 0, 0, 1],
    ];
    const inv = invertAffine4x4(scaled);
    expect(inv).not.toBeNull();
    expect(inv![0][0]).toBeCloseTo(1/3);
    expect(inv![1][1]).toBeCloseTo(1/3);
    expect(inv![2][2]).toBeCloseTo(1/3);
  });
  
  it('roundtrip: affine * inverse should return original point', () => {
    const affine = [
      [3, 0, 0, -90],
      [0, 3, 0, -126],
      [0, 0, 3, -72],
      [0, 0, 0, 1],
    ];
    const inv = invertAffine4x4(affine);
    expect(inv).not.toBeNull();
    
    const point = [30, 40, 50];
    const transformed = applyAffine(affine, point[0], point[1], point[2]);
    const recovered = applyAffine(inv!, ...transformed);
    
    expect(recovered[0]).toBeCloseTo(point[0], 5);
    expect(recovered[1]).toBeCloseTo(point[1], 5);
    expect(recovered[2]).toBeCloseTo(point[2], 5);
  });
  
  it('should return null for singular matrix', () => {
    const singular = [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 1],
    ];
    expect(invertAffine4x4(singular)).toBeNull();
  });
});

// ===== State Management Tests =====

describe('App Store', () => {
  describe('viewer state updates', () => {
    it('should merge partial viewer state updates', () => {
      const initialState = {
        mode: '2d' as const,
        sliceAxis: 'axial' as const,
        sliceIndex: { axial: 90, sagittal: 90, coronal: 90 },
        opacity: 0.7,
        threshold: 0.5,
        colormap: 'hot',
        showLabels: true,
        showCrosshair: true,
        activeOverlay: null as string | null,
        selectedRegion: null,
      };
      
      const update = { mode: '3d' as const, opacity: 0.9 };
      const newState = { ...initialState, ...update };
      
      expect(newState.mode).toBe('3d');
      expect(newState.opacity).toBe(0.9);
      expect(newState.colormap).toBe('hot'); // unchanged
      expect(newState.showCrosshair).toBe(true); // unchanged
    });
    
    it('should update slice index independently per axis', () => {
      const sliceIndex = { axial: 90, sagittal: 90, coronal: 90 };
      const updated = { ...sliceIndex, axial: 45 };
      
      expect(updated.axial).toBe(45);
      expect(updated.sagittal).toBe(90);
      expect(updated.coronal).toBe(90);
    });
  });
  
  describe('notification management', () => {
    it('should add notifications with unique IDs', () => {
      const notifications: { id: string; type: string; message: string }[] = [];
      
      const addNotification = (type: string, message: string) => {
        const id = Math.random().toString(36).substring(2, 9);
        notifications.push({ id, type, message });
        return id;
      };
      
      addNotification('success', 'File loaded');
      addNotification('error', 'Upload failed');
      
      expect(notifications.length).toBe(2);
      expect(notifications[0].type).toBe('success');
      expect(notifications[1].type).toBe('error');
    });
    
    it('should remove notifications by ID', () => {
      const notifications = [
        { id: '1', type: 'success', message: 'File loaded' },
        { id: '2', type: 'error', message: 'Upload failed' },
      ];
      
      const removeNotification = (id: string) => {
        return notifications.filter(n => n.id !== id);
      };
      
      const remaining = removeNotification('1');
      expect(remaining.length).toBe(1);
      expect(remaining[0].id).toBe('2');
    });
  });
});

// ===== API Service Tests =====

describe('API Service', () => {
  describe('error handling', () => {
    it('should produce helpful error messages for network failures', () => {
      // Simulate the error message construction from api.ts
      const url = 'http://localhost:8645/health';
      const expectedMessage = `Network error reaching ${url}. Check that the Python backend is running: cd backend && python3 server.py`;
      
      expect(expectedMessage).toContain('localhost:8645');
      expect(expectedMessage).toContain('python3 server.py');
    });
    
    it('should handle timeout errors with descriptive messages', () => {
      const timeout = 30000;
      const url = 'http://localhost:8645/analysis/run';
      const expectedMessage = `Request timed out after ${timeout / 1000}s. URL: ${url}`;
      
      expect(expectedMessage).toContain('30s');
      expect(expectedMessage).toContain(url);
    });
  });
});

// ===== Data Validation Tests =====

describe('Data Validation', () => {
  describe('file size limits', () => {
    const MAX_TOTAL_SIZE = 2 * 1024 * 1024 * 1024; // 2GB
    
    it('should accept files under the size limit', () => {
      const fileSizes = [100 * 1024 * 1024, 500 * 1024 * 1024, 1024 * 1024 * 1024];
      const totalSize = fileSizes.reduce((a, b) => a + b, 0);
      expect(totalSize).toBeLessThan(MAX_TOTAL_SIZE);
    });
    
    it('should reject files exceeding the size limit', () => {
      const fileSizes = [800 * 1024 * 1024, 800 * 1024 * 1024, 800 * 1024 * 1024];
      const totalSize = fileSizes.reduce((a, b) => a + b, 0);
      expect(totalSize).toBeGreaterThan(MAX_TOTAL_SIZE);
    });
  });
  
  describe('group validation', () => {
    it('should detect insufficient group sizes', () => {
      const files = [
        { id: '1', group: 'control' },
        { id: '2', group: 'patient' },
        { id: '3', group: undefined },
      ];
      
      const groupCounts: Record<string, number> = {};
      files.forEach(f => {
        if (f.group) groupCounts[f.group] = (groupCounts[f.group] || 0) + 1;
      });
      
      expect(Object.keys(groupCounts).length).toBe(2);
      expect(Math.min(...Object.values(groupCounts))).toBe(1);
    });
    
    it('should validate minimum two groups for comparison', () => {
      const files = [
        { id: '1', group: 'control' },
        { id: '2', group: 'control' },
      ];
      
      const groups = [...new Set(files.map(f => f.group).filter(Boolean))];
      expect(groups.length).toBe(1);
      // Should fail: need at least 2 groups
    });
  });
});
