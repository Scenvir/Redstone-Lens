// Independent bell / quasi-connectivity test for the isolated parity harness.
// Two copies share the same input timing. The second has air in place of the bell.
import java.io.*;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.*;
import net.minecraft.core.registries.Registries;
import net.minecraft.server.level.*;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.*;
import static net.minecraft.world.level.block.state.properties.BlockStateProperties.*;

class Experiment implements AutoCloseable {
  final ServerLevel w;
  final PrintWriter out;
  int warm, age = -1;
  Experiment(ServerLevel world, String[] args) throws IOException {
    w = world;
    out = new PrintWriter("bell.tsv");
    w.setChunkForced(0,0,true);
    w.getChunk(0,0);
  }
  void put(BlockPos p, String spec) throws Exception {
    var registry = w.registryAccess().lookupOrThrow(Registries.BLOCK);
    var state = BlockStateParser.parseForBlock(registry, "minecraft:"+spec, false).blockState();
    w.setBlock(p, state, Block.UPDATE_KNOWN_SHAPE);
  }
  BlockPos center(int i) { return new BlockPos(5, 200, 4+7*i); }
  void install() throws Exception {
    for (int i=0; i<2; i++) {
      var p = center(i);
      put(p.above(), "stone");
      put(p.above().east(), "stone");
      put(p.above(2).east(), "lever[face=floor,facing=north,powered=false]");
      put(p.above(2), "redstone_wire[north=side,south=side,east=side,west=side]");
      put(p.west(), "sticky_piston[facing=up]");
      if (i==0) put(p, "bell[attachment=ceiling,facing=north]");
      put(p.north(), "redstone_lamp");
      put(p.south(), "observer[facing=north]");
    }
  }
  void input(boolean on) {
    for (int i=0; i<2; i++) {
      var lever = center(i).above(2).east();
      w.setBlockAndUpdate(lever, w.getBlockState(lever).setValue(POWERED,on));
      w.updateNeighborsAt(lever.below(), Blocks.LEVER);
    }
  }
  void sample(int t) {
    for (int i=0; i<2; i++) {
      var p = center(i);
      out.println((i==0?"bell":"air")+" "+t
        +" "+w.getBlockState(p.above(2)).getValue(POWER)
        +" "+w.getBlockState(p).getValueOrElse(POWERED,false)
        +" "+w.getBlockState(p.west()).getValueOrElse(EXTENDED,false)
        +" "+w.getBlockState(p.south()).getValue(POWERED)
        +" "+w.getBlockState(p.north()).getValue(LIT));
    }
  }
  void beforeTick() {
    if (age>=0) return;
    java.util.concurrent.locks.LockSupport.parkNanos(2_000_000);
    if (++warm>5000) throw new IllegalStateException("chunk loading timeout");
    if (warm<30 || !w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0))) return;
    try {
      install();
      sample(-1);
      input(true);
      sample(0);
      age=0;
    } catch (Exception ex) { throw new RuntimeException(ex); }
  }
  boolean step() {
    if (age<0) return false;
    if (++age==8) input(false);
    sample(age);
    return age>=15;
  }
  boolean clockDuringTrial(){return false;}
  public void close(){out.close();}
}
