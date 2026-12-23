// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_model.h`'s enums and field names, and `sim_model.cpp`'s `DeviceInfo`,
 * `TypeInfo` and `SpiceInfo` tables. Apart from the class so that the model classes, which extend
 * `SIM_MODEL`, and the generators can read them without an import cycle.
 */

/** `SIM_MODEL::DEVICE_T`, in upstream's order. */
export enum DEVICE_T {
  NONE,
  R,
  C,
  L,
  K,
  TLINE,
  SW,
  D,
  NPN,
  PNP,
  NJFET,
  PJFET,
  NMES,
  PMES,
  NMOS,
  PMOS,
  V,
  I,
  E,
  F,
  G,
  H,
  SUBCKT,
  XSPICE,
  KIBIS,
  SPICE,
}

/** `SIM_MODEL::TYPE`, in upstream's order, which `TYPE_ITERATOR` searches in. */
export enum TYPE {
  NONE,
  R,
  R_POT,
  R_BEHAVIORAL,
  C,
  C_BEHAVIORAL,
  L,
  L_BEHAVIORAL,
  K,
  TLINE_Z0,
  TLINE_RLGC,
  SW_V,
  SW_I,
  D,
  NPN_VBIC,
  PNP_VBIC,
  NPN_GUMMELPOON,
  PNP_GUMMELPOON,
  NPN_HICUM2,
  PNP_HICUM2,
  NJFET_SHICHMANHODGES,
  PJFET_SHICHMANHODGES,
  NJFET_PARKERSKELLERN,
  PJFET_PARKERSKELLERN,
  NMES_STATZ,
  PMES_STATZ,
  NMES_YTTERDAL,
  PMES_YTTERDAL,
  NMES_HFET1,
  PMES_HFET1,
  NMES_HFET2,
  PMES_HFET2,
  NMOS_VDMOS,
  PMOS_VDMOS,
  NMOS_MOS1,
  PMOS_MOS1,
  NMOS_MOS2,
  PMOS_MOS2,
  NMOS_MOS3,
  PMOS_MOS3,
  NMOS_BSIM1,
  PMOS_BSIM1,
  NMOS_BSIM2,
  PMOS_BSIM2,
  NMOS_MOS6,
  PMOS_MOS6,
  NMOS_MOS9,
  PMOS_MOS9,
  NMOS_BSIM3,
  PMOS_BSIM3,
  NMOS_B4SOI,
  PMOS_B4SOI,
  NMOS_BSIM4,
  PMOS_BSIM4,
  NMOS_B3SOIFD,
  PMOS_B3SOIFD,
  NMOS_B3SOIDD,
  PMOS_B3SOIDD,
  NMOS_B3SOIPD,
  PMOS_B3SOIPD,
  NMOS_HISIM2,
  PMOS_HISIM2,
  NMOS_HISIMHV1,
  PMOS_HISIMHV1,
  NMOS_HISIMHV2,
  PMOS_HISIMHV2,
  V,
  V_SIN,
  V_PULSE,
  V_EXP,
  V_AM,
  V_SFFM,
  V_VCL,
  V_CCL,
  V_PWL,
  V_WHITENOISE,
  V_PINKNOISE,
  V_BURSTNOISE,
  V_RANDUNIFORM,
  V_RANDGAUSSIAN,
  V_RANDEXP,
  V_RANDPOISSON,
  V_BEHAVIORAL,
  I,
  I_SIN,
  I_PULSE,
  I_EXP,
  I_AM,
  I_SFFM,
  I_VCL,
  I_CCL,
  I_PWL,
  I_WHITENOISE,
  I_PINKNOISE,
  I_BURSTNOISE,
  I_RANDUNIFORM,
  I_RANDGAUSSIAN,
  I_RANDEXP,
  I_RANDPOISSON,
  I_BEHAVIORAL,
  SUBCKT,
  XSPICE,
  KIBIS_DEVICE,
  KIBIS_DRIVER_DC,
  KIBIS_DRIVER_RECT,
  KIBIS_DRIVER_PRBS,
  RAWSPICE,
}

/** `SIM_MODEL::TYPE_ITERATOR()`. */
export const TYPES: readonly TYPE[] = Object.values(TYPE).filter(
  (v): v is TYPE => typeof v === 'number',
);

/** `SIM_MODEL::PARAM::DIR`. */
export enum DIR {
  DIR_IN,
  DIR_OUT,
  DIR_INOUT,
}

/** `SIM_MODEL::PARAM::CATEGORY`. */
export enum CATEGORY {
  PRINCIPAL,
  GEOMETRY,
  AC,
  DC,
  CAPACITANCE,
  TEMPERATURE,
  NOISE,
  DISTRIBUTED_QUANTITIES,
  LIMITING_VALUES,
  S_PARAM,
  ADVANCED,
  FLAGS,
  WAVEFORM,
  INITIAL_CONDITIONS,
  SUPERFLUOUS,
}

export interface DEVICE_INFO {
  readonly fieldValue: string;
  readonly description: string;
  readonly showInMenu: boolean;
}

/** `SIM_MODEL::INFO`. */
export interface TYPE_INFO {
  readonly deviceType: DEVICE_T;
  readonly fieldValue: string;
  readonly description: string;
}

export interface SPICE_INFO {
  readonly itemType: string;
  readonly modelType: string;
  readonly functionName: string;
  readonly level: string;
  readonly isDefaultLevel: boolean;
  readonly hasExpression: boolean;
  readonly version: string;
}

type DEVICE_ROW = readonly [fieldValue: string, description: string, showInMenu: boolean];

const DEVICE_INFOS: Readonly<Record<DEVICE_T, DEVICE_ROW>> = {
  [DEVICE_T.NONE]: ['', '', true],
  [DEVICE_T.R]: ['R', 'Resistor', true],
  [DEVICE_T.C]: ['C', 'Capacitor', true],
  [DEVICE_T.L]: ['L', 'Inductor', true],
  [DEVICE_T.K]: ['K', 'Mutual Inductance Statement', true],
  [DEVICE_T.TLINE]: ['TLINE', 'Transmission Line', true],
  [DEVICE_T.SW]: ['SW', 'Switch', true],
  [DEVICE_T.D]: ['D', 'Diode', true],
  [DEVICE_T.NPN]: ['NPN', 'NPN BJT', true],
  [DEVICE_T.PNP]: ['PNP', 'PNP BJT', true],
  [DEVICE_T.NJFET]: ['NJFET', 'N-channel JFET', true],
  [DEVICE_T.PJFET]: ['PJFET', 'P-channel JFET', true],
  [DEVICE_T.NMES]: ['NMES', 'N-channel MESFET', true],
  [DEVICE_T.PMES]: ['PMES', 'P-channel MESFET', true],
  [DEVICE_T.NMOS]: ['NMOS', 'N-channel MOSFET', true],
  [DEVICE_T.PMOS]: ['PMOS', 'P-channel MOSFET', true],
  [DEVICE_T.V]: ['V', 'Voltage Source', true],
  [DEVICE_T.I]: ['I', 'Current Source', true],
  [DEVICE_T.E]: ['E', 'Voltage Source', false],
  [DEVICE_T.F]: ['F', 'Current Source', false],
  [DEVICE_T.G]: ['G', 'Current Source', false],
  [DEVICE_T.H]: ['H', 'Voltage Source', false],
  [DEVICE_T.SUBCKT]: ['SUBCKT', 'Subcircuit', false],
  [DEVICE_T.XSPICE]: ['XSPICE', 'XSPICE Code Model', true],
  [DEVICE_T.KIBIS]: ['IBIS', 'IBIS Model', false],
  [DEVICE_T.SPICE]: ['SPICE', 'Raw SPICE Element', true],
};

type TYPE_ROW = readonly [deviceType: DEVICE_T, fieldValue: string, description: string];

const TYPE_INFOS: Readonly<Record<TYPE, TYPE_ROW>> = {
  [TYPE.NONE]: [DEVICE_T.NONE, '', ''],
  [TYPE.R]: [DEVICE_T.R, '', 'Ideal'],
  [TYPE.R_POT]: [DEVICE_T.R, 'POT', 'Potentiometer'],
  [TYPE.R_BEHAVIORAL]: [DEVICE_T.R, '=', 'Behavioral'],
  [TYPE.C]: [DEVICE_T.C, '', 'Ideal'],
  [TYPE.C_BEHAVIORAL]: [DEVICE_T.C, '=', 'Behavioral'],
  [TYPE.L]: [DEVICE_T.L, '', 'Ideal'],
  [TYPE.L_BEHAVIORAL]: [DEVICE_T.L, '=', 'Behavioral'],
  [TYPE.K]: [DEVICE_T.K, '', 'Mutual Inductance Statement'],
  [TYPE.TLINE_Z0]: [DEVICE_T.TLINE, '', 'Characteristic impedance'],
  [TYPE.TLINE_RLGC]: [DEVICE_T.TLINE, 'RLGC', 'RLGC'],
  [TYPE.SW_V]: [DEVICE_T.SW, 'V', 'Voltage-controlled'],
  [TYPE.SW_I]: [DEVICE_T.SW, 'I', 'Current-controlled'],
  [TYPE.D]: [DEVICE_T.D, '', ''],
  [TYPE.NPN_VBIC]: [DEVICE_T.NPN, 'VBIC', 'VBIC'],
  [TYPE.PNP_VBIC]: [DEVICE_T.PNP, 'VBIC', 'VBIC'],
  [TYPE.NPN_GUMMELPOON]: [DEVICE_T.NPN, 'GUMMELPOON', 'Gummel-Poon'],
  [TYPE.PNP_GUMMELPOON]: [DEVICE_T.PNP, 'GUMMELPOON', 'Gummel-Poon'],
  [TYPE.NPN_HICUM2]: [DEVICE_T.NPN, 'HICUML2', 'HICUM level 2'],
  [TYPE.PNP_HICUM2]: [DEVICE_T.PNP, 'HICUML2', 'HICUM level 2'],
  [TYPE.NJFET_SHICHMANHODGES]: [DEVICE_T.NJFET, 'SHICHMANHODGES', 'Shichman-Hodges'],
  [TYPE.PJFET_SHICHMANHODGES]: [DEVICE_T.PJFET, 'SHICHMANHODGES', 'Shichman-Hodges'],
  [TYPE.NJFET_PARKERSKELLERN]: [DEVICE_T.NJFET, 'PARKERSKELLERN', 'Parker-Skellern'],
  [TYPE.PJFET_PARKERSKELLERN]: [DEVICE_T.PJFET, 'PARKERSKELLERN', 'Parker-Skellern'],
  [TYPE.NMES_STATZ]: [DEVICE_T.NMES, 'STATZ', 'Statz'],
  [TYPE.PMES_STATZ]: [DEVICE_T.PMES, 'STATZ', 'Statz'],
  [TYPE.NMES_YTTERDAL]: [DEVICE_T.NMES, 'YTTERDAL', 'Ytterdal'],
  [TYPE.PMES_YTTERDAL]: [DEVICE_T.PMES, 'YTTERDAL', 'Ytterdal'],
  [TYPE.NMES_HFET1]: [DEVICE_T.NMES, 'HFET1', 'HFET1'],
  [TYPE.PMES_HFET1]: [DEVICE_T.PMES, 'HFET1', 'HFET1'],
  [TYPE.NMES_HFET2]: [DEVICE_T.NMES, 'HFET2', 'HFET2'],
  [TYPE.PMES_HFET2]: [DEVICE_T.PMES, 'HFET2', 'HFET2'],
  [TYPE.NMOS_VDMOS]: [DEVICE_T.NMOS, 'VDMOS', 'VDMOS'],
  [TYPE.PMOS_VDMOS]: [DEVICE_T.PMOS, 'VDMOS', 'VDMOS'],
  [TYPE.NMOS_MOS1]: [DEVICE_T.NMOS, 'MOS1', 'Classical quadratic (MOS1)'],
  [TYPE.PMOS_MOS1]: [DEVICE_T.PMOS, 'MOS1', 'Classical quadratic (MOS1)'],
  [TYPE.NMOS_MOS2]: [DEVICE_T.NMOS, 'MOS2', 'Grove-Frohman (MOS2)'],
  [TYPE.PMOS_MOS2]: [DEVICE_T.PMOS, 'MOS2', 'Grove-Frohman (MOS2)'],
  [TYPE.NMOS_MOS3]: [DEVICE_T.NMOS, 'MOS3', 'MOS3'],
  [TYPE.PMOS_MOS3]: [DEVICE_T.PMOS, 'MOS3', 'MOS3'],
  [TYPE.NMOS_BSIM1]: [DEVICE_T.NMOS, 'BSIM1', 'BSIM1'],
  [TYPE.PMOS_BSIM1]: [DEVICE_T.PMOS, 'BSIM1', 'BSIM1'],
  [TYPE.NMOS_BSIM2]: [DEVICE_T.NMOS, 'BSIM2', 'BSIM2'],
  [TYPE.PMOS_BSIM2]: [DEVICE_T.PMOS, 'BSIM2', 'BSIM2'],
  [TYPE.NMOS_MOS6]: [DEVICE_T.NMOS, 'MOS6', 'MOS6'],
  [TYPE.PMOS_MOS6]: [DEVICE_T.PMOS, 'MOS6', 'MOS6'],
  [TYPE.NMOS_MOS9]: [DEVICE_T.NMOS, 'MOS9', 'MOS9'],
  [TYPE.PMOS_MOS9]: [DEVICE_T.PMOS, 'MOS9', 'MOS9'],
  [TYPE.NMOS_BSIM3]: [DEVICE_T.NMOS, 'BSIM3', 'BSIM3'],
  [TYPE.PMOS_BSIM3]: [DEVICE_T.PMOS, 'BSIM3', 'BSIM3'],
  [TYPE.NMOS_B4SOI]: [DEVICE_T.NMOS, 'B4SOI', 'BSIM4 SOI (B4SOI)'],
  [TYPE.PMOS_B4SOI]: [DEVICE_T.PMOS, 'B4SOI', 'BSIM4 SOI (B4SOI)'],
  [TYPE.NMOS_BSIM4]: [DEVICE_T.NMOS, 'BSIM4', 'BSIM4'],
  [TYPE.PMOS_BSIM4]: [DEVICE_T.PMOS, 'BSIM4', 'BSIM4'],
  [TYPE.NMOS_B3SOIFD]: [DEVICE_T.NMOS, 'B3SOIFD', 'B3SOIFD (BSIM3 FD-SOI)'],
  [TYPE.PMOS_B3SOIFD]: [DEVICE_T.PMOS, 'B3SOIFD', 'B3SOIFD (BSIM3 FD-SOI)'],
  [TYPE.NMOS_B3SOIDD]: [DEVICE_T.NMOS, 'B3SOIDD', 'B3SOIDD (BSIM3 SOI)'],
  [TYPE.PMOS_B3SOIDD]: [DEVICE_T.PMOS, 'B3SOIDD', 'B3SOIDD (BSIM3 SOI)'],
  [TYPE.NMOS_B3SOIPD]: [DEVICE_T.NMOS, 'B3SOIPD', 'B3SOIPD (BSIM3 PD-SOI)'],
  [TYPE.PMOS_B3SOIPD]: [DEVICE_T.PMOS, 'B3SOIPD', 'B3SOIPD (BSIM3 PD-SOI)'],
  [TYPE.NMOS_HISIM2]: [DEVICE_T.NMOS, 'HISIM2', 'HiSIM2'],
  [TYPE.PMOS_HISIM2]: [DEVICE_T.PMOS, 'HISIM2', 'HiSIM2'],
  [TYPE.NMOS_HISIMHV1]: [DEVICE_T.NMOS, 'HISIMHV1', 'HiSIM_HV1'],
  [TYPE.PMOS_HISIMHV1]: [DEVICE_T.PMOS, 'HISIMHV1', 'HiSIM_HV1'],
  [TYPE.NMOS_HISIMHV2]: [DEVICE_T.NMOS, 'HISIMHV2', 'HiSIM_HV2'],
  [TYPE.PMOS_HISIMHV2]: [DEVICE_T.PMOS, 'HISIMHV2', 'HiSIM_HV2'],
  [TYPE.V]: [DEVICE_T.V, 'DC', 'DC'],
  [TYPE.V_SIN]: [DEVICE_T.V, 'SIN', 'Sine'],
  [TYPE.V_PULSE]: [DEVICE_T.V, 'PULSE', 'Pulse'],
  [TYPE.V_EXP]: [DEVICE_T.V, 'EXP', 'Exponential'],
  [TYPE.V_AM]: [DEVICE_T.V, 'AM', 'Amplitude modulated'],
  [TYPE.V_SFFM]: [DEVICE_T.V, 'SFFM', 'Single-frequency FM'],
  [TYPE.V_VCL]: [DEVICE_T.E, '', 'Voltage-controlled'],
  [TYPE.V_CCL]: [DEVICE_T.H, '', 'Current-controlled'],
  [TYPE.V_PWL]: [DEVICE_T.V, 'PWL', 'Piecewise linear'],
  [TYPE.V_WHITENOISE]: [DEVICE_T.V, 'WHITENOISE', 'White noise'],
  [TYPE.V_PINKNOISE]: [DEVICE_T.V, 'PINKNOISE', 'Pink noise (1/f)'],
  [TYPE.V_BURSTNOISE]: [DEVICE_T.V, 'BURSTNOISE', 'Burst noise'],
  [TYPE.V_RANDUNIFORM]: [DEVICE_T.V, 'RANDUNIFORM', 'Random uniform'],
  [TYPE.V_RANDGAUSSIAN]: [DEVICE_T.V, 'RANDGAUSSIAN', 'Random Gaussian'],
  [TYPE.V_RANDEXP]: [DEVICE_T.V, 'RANDEXP', 'Random exponential'],
  [TYPE.V_RANDPOISSON]: [DEVICE_T.V, 'RANDPOISSON', 'Random Poisson'],
  [TYPE.V_BEHAVIORAL]: [DEVICE_T.V, '=', 'Behavioral'],
  [TYPE.I]: [DEVICE_T.I, 'DC', 'DC'],
  [TYPE.I_SIN]: [DEVICE_T.I, 'SIN', 'Sine'],
  [TYPE.I_PULSE]: [DEVICE_T.I, 'PULSE', 'Pulse'],
  [TYPE.I_EXP]: [DEVICE_T.I, 'EXP', 'Exponential'],
  [TYPE.I_AM]: [DEVICE_T.I, 'AM', 'Amplitude modulated'],
  [TYPE.I_SFFM]: [DEVICE_T.I, 'SFFM', 'Single-frequency FM'],
  [TYPE.I_VCL]: [DEVICE_T.G, '', 'Voltage-controlled'],
  [TYPE.I_CCL]: [DEVICE_T.F, '', 'Current-controlled'],
  [TYPE.I_PWL]: [DEVICE_T.I, 'PWL', 'Piecewise linear'],
  [TYPE.I_WHITENOISE]: [DEVICE_T.I, 'WHITENOISE', 'White noise'],
  [TYPE.I_PINKNOISE]: [DEVICE_T.I, 'PINKNOISE', 'Pink noise (1/f)'],
  [TYPE.I_BURSTNOISE]: [DEVICE_T.I, 'BURSTNOISE', 'Burst noise'],
  [TYPE.I_RANDUNIFORM]: [DEVICE_T.I, 'RANDUNIFORM', 'Random uniform'],
  [TYPE.I_RANDGAUSSIAN]: [DEVICE_T.I, 'RANDGAUSSIAN', 'Random Gaussian'],
  [TYPE.I_RANDEXP]: [DEVICE_T.I, 'RANDEXP', 'Random exponential'],
  [TYPE.I_RANDPOISSON]: [DEVICE_T.I, 'RANDPOISSON', 'Random Poisson'],
  [TYPE.I_BEHAVIORAL]: [DEVICE_T.I, '=', 'Behavioral'],
  [TYPE.SUBCKT]: [DEVICE_T.SUBCKT, '', 'Subcircuit'],
  [TYPE.XSPICE]: [DEVICE_T.XSPICE, '', ''],
  [TYPE.KIBIS_DEVICE]: [DEVICE_T.KIBIS, 'DEVICE', 'Device'],
  [TYPE.KIBIS_DRIVER_DC]: [DEVICE_T.KIBIS, 'DCDRIVER', 'DC driver'],
  [TYPE.KIBIS_DRIVER_RECT]: [DEVICE_T.KIBIS, 'RECTDRIVER', 'Rectangular wave driver'],
  [TYPE.KIBIS_DRIVER_PRBS]: [DEVICE_T.KIBIS, 'PRBSDRIVER', 'PRBS driver'],
  [TYPE.RAWSPICE]: [DEVICE_T.SPICE, '', ''],
};

type SPICE_ROW = readonly [
  itemType?: string,
  modelType?: string,
  functionName?: string,
  level?: string,
  isDefaultLevel?: boolean,
  hasExpression?: boolean,
  version?: string,
];

const SPICE_INFOS: Readonly<Record<TYPE, SPICE_ROW>> = {
  [TYPE.NONE]: [],
  [TYPE.R]: ['R', ''],
  [TYPE.R_POT]: ['A', ''],
  [TYPE.R_BEHAVIORAL]: ['R', '', '', '0', false, true],
  [TYPE.C]: ['C', ''],
  [TYPE.C_BEHAVIORAL]: ['C', '', '', '0', false, true],
  [TYPE.L]: ['L', ''],
  [TYPE.L_BEHAVIORAL]: ['L', '', '', '0', false, true],
  [TYPE.K]: ['K', ''],
  [TYPE.TLINE_Z0]: ['O', 'LTRA'],
  [TYPE.TLINE_RLGC]: ['O', 'LTRA'],
  [TYPE.SW_V]: ['S', 'SW'],
  [TYPE.SW_I]: ['W', 'CSW'],
  [TYPE.D]: ['D', 'D'],
  [TYPE.NPN_VBIC]: ['Q', 'NPN', '', '4'],
  [TYPE.PNP_VBIC]: ['Q', 'PNP', '', '4'],
  [TYPE.NPN_GUMMELPOON]: ['Q', 'NPN', '', '1', true],
  [TYPE.PNP_GUMMELPOON]: ['Q', 'PNP', '', '1', true],
  [TYPE.NPN_HICUM2]: ['Q', 'NPN', '', '8'],
  [TYPE.PNP_HICUM2]: ['Q', 'PNP', '', '8'],
  [TYPE.NJFET_SHICHMANHODGES]: ['J', 'NJF', '', '1', true],
  [TYPE.PJFET_SHICHMANHODGES]: ['J', 'PJF', '', '1', true],
  [TYPE.NJFET_PARKERSKELLERN]: ['J', 'NJF', '', '2'],
  [TYPE.PJFET_PARKERSKELLERN]: ['J', 'PJF', '', '2'],
  [TYPE.NMES_STATZ]: ['Z', 'NMF', '', '1', true],
  [TYPE.PMES_STATZ]: ['Z', 'PMF', '', '1', true],
  [TYPE.NMES_YTTERDAL]: ['Z', 'NMF', '', '2'],
  [TYPE.PMES_YTTERDAL]: ['Z', 'PMF', '', '2'],
  [TYPE.NMES_HFET1]: ['Z', 'NMF', '', '5'],
  [TYPE.PMES_HFET1]: ['Z', 'PMF', '', '5'],
  [TYPE.NMES_HFET2]: ['Z', 'NMF', '', '6'],
  [TYPE.PMES_HFET2]: ['Z', 'PMF', '', '6'],
  [TYPE.NMOS_VDMOS]: ['M', 'VDMOS NCHAN'],
  [TYPE.PMOS_VDMOS]: ['M', 'VDMOS PCHAN'],
  [TYPE.NMOS_MOS1]: ['M', 'NMOS', '', '1', true],
  [TYPE.PMOS_MOS1]: ['M', 'PMOS', '', '1', true],
  [TYPE.NMOS_MOS2]: ['M', 'NMOS', '', '2'],
  [TYPE.PMOS_MOS2]: ['M', 'PMOS', '', '2'],
  [TYPE.NMOS_MOS3]: ['M', 'NMOS', '', '3'],
  [TYPE.PMOS_MOS3]: ['M', 'PMOS', '', '3'],
  [TYPE.NMOS_BSIM1]: ['M', 'NMOS', '', '4'],
  [TYPE.PMOS_BSIM1]: ['M', 'PMOS', '', '4'],
  [TYPE.NMOS_BSIM2]: ['M', 'NMOS', '', '5'],
  [TYPE.PMOS_BSIM2]: ['M', 'PMOS', '', '5'],
  [TYPE.NMOS_MOS6]: ['M', 'NMOS', '', '6'],
  [TYPE.PMOS_MOS6]: ['M', 'PMOS', '', '6'],
  [TYPE.NMOS_MOS9]: ['M', 'NMOS', '', '9'],
  [TYPE.PMOS_MOS9]: ['M', 'PMOS', '', '9'],
  [TYPE.NMOS_BSIM3]: ['M', 'NMOS', '', '8'],
  [TYPE.PMOS_BSIM3]: ['M', 'PMOS', '', '8'],
  [TYPE.NMOS_B4SOI]: ['M', 'NMOS', '', '10'],
  [TYPE.PMOS_B4SOI]: ['M', 'PMOS', '', '10'],
  [TYPE.NMOS_BSIM4]: ['M', 'NMOS', '', '14'],
  [TYPE.PMOS_BSIM4]: ['M', 'PMOS', '', '14'],
  [TYPE.NMOS_B3SOIFD]: ['M', 'NMOS', '', '55'],
  [TYPE.PMOS_B3SOIFD]: ['M', 'PMOS', '', '55'],
  [TYPE.NMOS_B3SOIDD]: ['M', 'NMOS', '', '56'],
  [TYPE.PMOS_B3SOIDD]: ['M', 'PMOS', '', '56'],
  [TYPE.NMOS_B3SOIPD]: ['M', 'NMOS', '', '57'],
  [TYPE.PMOS_B3SOIPD]: ['M', 'PMOS', '', '57'],
  [TYPE.NMOS_HISIM2]: ['M', 'NMOS', '', '68'],
  [TYPE.PMOS_HISIM2]: ['M', 'PMOS', '', '68'],
  [TYPE.NMOS_HISIMHV1]: ['M', 'NMOS', '', '73', false, false, '1.2.4'],
  [TYPE.PMOS_HISIMHV1]: ['M', 'PMOS', '', '73', false, false, '1.2.4'],
  [TYPE.NMOS_HISIMHV2]: ['M', 'NMOS', '', '73', false, false, '2.2.0'],
  [TYPE.PMOS_HISIMHV2]: ['M', 'PMOS', '', '73', false, false, '2.2.0'],
  [TYPE.V]: ['V', '', 'DC'],
  [TYPE.V_SIN]: ['V', '', 'SIN'],
  [TYPE.V_PULSE]: ['V', '', 'PULSE'],
  [TYPE.V_EXP]: ['V', '', 'EXP'],
  [TYPE.V_AM]: ['V', '', 'AM'],
  [TYPE.V_SFFM]: ['V', '', 'SFFM'],
  [TYPE.V_VCL]: ['E', '', ''],
  [TYPE.V_CCL]: ['H', '', ''],
  [TYPE.V_PWL]: ['V', '', 'PWL'],
  [TYPE.V_WHITENOISE]: ['V', '', 'TRNOISE'],
  [TYPE.V_PINKNOISE]: ['V', '', 'TRNOISE'],
  [TYPE.V_BURSTNOISE]: ['V', '', 'TRNOISE'],
  [TYPE.V_RANDUNIFORM]: ['V', '', 'TRRANDOM'],
  [TYPE.V_RANDGAUSSIAN]: ['V', '', 'TRRANDOM'],
  [TYPE.V_RANDEXP]: ['V', '', 'TRRANDOM'],
  [TYPE.V_RANDPOISSON]: ['V', '', 'TRRANDOM'],
  [TYPE.V_BEHAVIORAL]: ['B'],
  [TYPE.I]: ['I', '', 'DC'],
  [TYPE.I_SIN]: ['I', '', 'SIN'],
  [TYPE.I_PULSE]: ['I', '', 'PULSE'],
  [TYPE.I_EXP]: ['I', '', 'EXP'],
  [TYPE.I_AM]: ['I', '', 'AM'],
  [TYPE.I_SFFM]: ['I', '', 'SFFM'],
  [TYPE.I_VCL]: ['G', '', ''],
  [TYPE.I_CCL]: ['F', '', ''],
  [TYPE.I_PWL]: ['I', '', 'PWL'],
  [TYPE.I_WHITENOISE]: ['I', '', 'TRNOISE'],
  [TYPE.I_PINKNOISE]: ['I', '', 'TRNOISE'],
  [TYPE.I_BURSTNOISE]: ['I', '', 'TRNOISE'],
  [TYPE.I_RANDUNIFORM]: ['I', '', 'TRRANDOM'],
  [TYPE.I_RANDGAUSSIAN]: ['I', '', 'TRRANDOM'],
  [TYPE.I_RANDEXP]: ['I', '', 'TRRANDOM'],
  [TYPE.I_RANDPOISSON]: ['I', '', 'TRRANDOM'],
  [TYPE.I_BEHAVIORAL]: ['B'],
  [TYPE.SUBCKT]: ['X'],
  [TYPE.XSPICE]: ['A'],
  [TYPE.KIBIS_DEVICE]: ['X'],
  [TYPE.KIBIS_DRIVER_DC]: ['X'],
  [TYPE.KIBIS_DRIVER_RECT]: ['X'],
  [TYPE.KIBIS_DRIVER_PRBS]: ['X'],
  [TYPE.RAWSPICE]: [],
};

export function DeviceInfo(aDeviceType: DEVICE_T): DEVICE_INFO {
  const [fieldValue, description, showInMenu] = DEVICE_INFOS[aDeviceType];

  return { fieldValue, description, showInMenu };
}

export function TypeInfo(aType: TYPE): TYPE_INFO {
  const [deviceType, fieldValue, description] = TYPE_INFOS[aType];

  return { deviceType, fieldValue, description };
}

export function SpiceInfo(aType: TYPE): SPICE_INFO {
  const row = SPICE_INFOS[aType];

  return {
    itemType: row[0] ?? '',
    modelType: row[1] ?? '',
    functionName: row[2] ?? '',
    level: row[3] ?? '',
    isDefaultLevel: row[4] ?? false,
    hasExpression: row[5] ?? false,
    version: row[6] ?? '',
  };
}

export const SIM_REFERENCE_FIELD = 'Reference';
export const SIM_VALUE_FIELD = 'Value';

export const SIM_DEVICE_FIELD = 'Sim.Device';
export const SIM_DEVICE_SUBTYPE_FIELD = 'Sim.Type';
export const SIM_PINS_FIELD = 'Sim.Pins';
export const SIM_PARAMS_FIELD = 'Sim.Params';
export const SIM_LIBRARY_FIELD = 'Sim.Library';
export const SIM_NAME_FIELD = 'Sim.Name';
export const SIM_NODES_FORMAT_FIELD = 'Sim.NodesFormat';

export const SIM_LEGACY_ENABLE_FIELD_V7 = 'Sim.Enable';
export const SIM_LEGACY_PRIMITIVE_FIELD = 'Spice_Primitive';
export const SIM_LEGACY_MODEL_FIELD = 'Spice_Model';
export const SIM_LEGACY_PINS_FIELD = 'Spice_Node_Sequence';
export const SIM_LEGACY_ENABLE_FIELD = 'Spice_Netlist_Enabled';
export const SIM_LEGACY_LIBRARY_FIELD = 'Spice_Lib_File';
